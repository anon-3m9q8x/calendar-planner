import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

// ---- Prisma クライアント ----
// Node（ローカル）では 1 つを使い回す。Cloudflare Workers ではリクエストごとに作る（DB 接続をリクエストをまたいで使えないため）。
// 各モジュールは `prisma` をそのまま使えばよい。中身は今のリクエスト（または定期処理）用のクライアントに振り分けられる。
const als = new AsyncLocalStorage();
let factory = null; // () => { client, close }
export function setPrismaFactory(fn) { factory = fn; }
export async function withPrisma(fn) {
  if (!factory) throw new Error('prisma factory is not set');
  const { client, close } = await factory();
  try { return await als.run(client, () => fn(client)); }
  finally { await close(); }
}
// Express 用: レスポンスが終わったら閉じる
export function prismaMiddleware(_req, res, next) {
  Promise.resolve().then(() => factory()).then(({ client, close }) => {
    let done = false;
    const fin = () => { if (!done) { done = true; close().catch(() => {}); } };
    res.on('finish', fin); res.on('close', fin);
    als.run(client, next);
  }, next);
}
export const prisma = new Proxy({}, {
  get(_t, k) {
    const c = als.getStore();
    if (!c) throw new Error('prisma is used outside of a request');
    const v = c[k];
    return typeof v === 'function' ? v.bind(c) : v;
  },
});

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status; this.code = code; this.extra = extra;
  }
}

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---- 暗号化した短命 Cookie の中身（AES-256-GCM, 鍵 = SHA-256('cookie:' + APP_SECRET)）----
// サーバーのメモリに状態を置けない（Workers ではリクエストごとに別のインスタンスになりうる）ので、
// ログイン途中の一時データ（WebAuthn のチャレンジ、Google ログインの state など）は Cookie に暗号化して持たせる。
const sealKey = () => {
  const sec = process.env.APP_SECRET;
  if (!sec) throw new HttpError(500, 'not_configured', 'APP_SECRET が未設定です');
  return crypto.createHash('sha256').update('cookie:' + sec).digest();
};
export function seal(obj, ttlMs) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', sealKey(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify({ ...obj, exp: Date.now() + ttlMs }), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}
export function unseal(s) {
  if (typeof s !== 'string' || s.length > 4000) return null;
  try {
    const b = Buffer.from(s, 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', sealKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    const o = JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
    return o && o.exp > Date.now() ? o : null;
  } catch { return null; }
}
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---- Asia/Tokyo (+09:00, DST なし) ⇔ UTC ----
export const TZ = 'Asia/Tokyo';
export const toUtc = (d, hm) => (hm ? new Date(`${d}T${hm}:00+09:00`) : null); // hm が空なら null（終了時刻なしの予定）
export const dateOnly = (d) => new Date(`${d}T00:00:00Z`); // @db.Date 用
export const fmtDate = (dt) => (dt && !Number.isNaN(dt.getTime()) ? dt.toISOString().slice(0, 10) : null);
export const fmtHm = (dt) => {
  if (!dt) return null;
  const j = new Date(dt.getTime() + 9 * 3600e3);
  return j.toISOString().slice(11, 16);
};
export const addDays = (d, n) => {
  const t = dateOnly(d); t.setUTCDate(t.getUTCDate() + n); return fmtDate(t);
};

// ---- 検証 ----
export const CATS = ['work', 'study', 'life', 'meal', 'fun'];
export const MARKS = ['', 'plan', 'star', 'heart', 'flag', 'check', 'alert', 'question']; // 既定の印（設定で名前・記号・色の変更や、独自の印の追加ができる）
export const MARK_RE = /^[a-z][a-z0-9]{0,15}$/;
export const STS = ['tentative', 'confirmed', 'active', 'done', 'postponed', 'cancelled'];
export const KINDS = ['home', 'work', 'station', 'facility', 'other'];
export const MODES = ['電車', 'バス', '徒歩', '自転車', '車', 'タクシー'];
export const SORTS = ['fast', 'cheap', 'tr', 'walk'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const isDate = (v) => typeof v === 'string' && DATE_RE.test(v) && fmtDate(dateOnly(v)) === v;
export const isHm = (v) => typeof v === 'string' && HM_RE.test(v);

export class V {
  constructor() { this.errors = {}; }
  err(f, m) { if (!this.errors[f]) this.errors[f] = m; }
  str(obj, f, { max, required } = {}) {
    if (!(f in obj)) { if (required) this.err(f, '必須項目です'); return; }
    const v = obj[f];
    if (typeof v !== 'string') return this.err(f, '文字列で指定してください');
    if (required && !v.trim()) return this.err(f, '必須項目です');
    if (max && v.length > max) this.err(f, `${max}文字以内で入力してください`);
  }
  url(obj, f) {
    if (!(f in obj)) return;
    const v = obj[f];
    if (typeof v !== 'string') return this.err(f, '文字列で指定してください');
    if (!v) return;
    if (v.length > 2000) return this.err(f, '2000文字以内で入力してください');
    let u; try { u = new URL(v); } catch { return this.err(f, 'URL の形式が正しくありません（https:// から入力してください）'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') this.err(f, 'http:// か https:// で始まる URL にしてください');
  }
  // 写真から読み取った移動経路 { from,to,dep,arr,min,tr,fare,walk,mode,legs:[{dep,arr,from,to,line,k}],text }。null で消す
  trip(obj, f) {
    if (!(f in obj) || obj[f] === null) return;
    const t = obj[f];
    if (typeof t !== 'object' || Array.isArray(t)) return this.err(f, 'オブジェクトか null で指定してください');
    const S = (x, n) => x == null || (typeof x === 'string' && x.length <= n);
    const N = (x, lo, hi) => x == null || (Number.isInteger(x) && x >= lo && x <= hi);
    const HM = (x) => x == null || isHm(x);
    const okKeys = ['from', 'to', 'dep', 'arr', 'min', 'tr', 'fare', 'walk', 'mode', 'legs', 'text'];
    if (Object.keys(t).some((k) => !okKeys.includes(k))) return this.err(f, '移動経路に不明な項目があります');
    if (!S(t.from, 100) || !S(t.to, 100) || !S(t.mode, 20) || !S(t.text, 4000) || !HM(t.dep) || !HM(t.arr)
      || !N(t.min, 0, 1440) || !N(t.tr, 0, 20) || !N(t.fare, 0, 1000000) || !N(t.walk, 0, 100000)) return this.err(f, '移動経路の内容が正しくありません');
    if (t.legs != null) {
      if (!Array.isArray(t.legs) || t.legs.length > 20) return this.err(f, '経路の区間は20件までです');
      for (const l of t.legs) {
        if (!l || typeof l !== 'object' || Object.keys(l).some((k) => !['dep', 'arr', 'from', 'to', 'line', 'k'].includes(k))
          || !HM(l.dep) || !HM(l.arr) || !S(l.from, 100) || !S(l.to, 100) || !S(l.line, 100) || !(l.k == null || l.k === 'ride' || l.k === 'walk'))
          return this.err(f, '経路の区間の内容が正しくありません');
      }
    }
  }
  // 印のキー。空文字＝印なし。既定の印か、設定で追加した独自の印（英小文字で始まる16文字以内）
  mark(obj, f) {
    if (!(f in obj)) return;
    const v = obj[f];
    if (typeof v !== 'string' || (v && !MARK_RE.test(v))) this.err(f, '印の指定が正しくありません');
  }
  // 前後の移動の時間帯 tbs〜tbe / tas〜tae。どちらも "HH:MM" か空文字。片方だけ・開始≧終了はエラー
  trvRange(obj) {
    for (const [a, b, l] of [['tbs', 'tbe', '前の移動'], ['tas', 'tae', '後の移動']]) {
      for (const k of [a, b]) if (k in obj && !(obj[k] === '' || isHm(obj[k]))) this.err(k, `${l}の時刻は HH:MM か空にしてください`);
      if (a in obj || b in obj) {
        const x = obj[a] || '', y = obj[b] || '';
        if (!!x !== !!y) this.err(a, `${l}は開始と終了を両方入れてください`);
        else if (x && y && isHm(x) && isHm(y) && x >= y) this.err(b, `${l}の終了は開始より後にしてください`);
      }
    }
  }
  bool(obj, f, { required } = {}) {
    if (!(f in obj)) { if (required) this.err(f, '必須項目です'); return; }
    if (typeof obj[f] !== 'boolean') this.err(f, 'true か false で指定してください');
  }
  int(obj, f, { min = 0, max = 100000, required, nullable } = {}) {
    if (!(f in obj)) { if (required) this.err(f, '必須項目です'); return; }
    const v = obj[f];
    if (v === null && nullable) return;
    if (!Number.isInteger(v) || v < min || v > max) this.err(f, `${min}〜${max} の整数で指定してください`);
  }
  oneOf(obj, f, list, { required } = {}) {
    if (!(f in obj)) { if (required) this.err(f, '必須項目です'); return; }
    if (!list.includes(obj[f])) this.err(f, `次のいずれかを指定してください: ${list.join(', ')}`);
  }
  date(obj, f, { required, nullable } = {}) {
    if (!(f in obj)) { if (required) this.err(f, '必須項目です'); return; }
    if (obj[f] === null && nullable) return;
    if (!isDate(obj[f])) this.err(f, '日付は YYYY-MM-DD 形式で指定してください');
  }
  hm(obj, f) {
    if (!(f in obj) || obj[f] === null) return;
    if (!isHm(obj[f])) this.err(f, '時刻は HH:MM 形式で指定してください');
  }
  // 終日/時刻の整合（merged = 更新後の値）
  timeRange(m) {
    if (this.errors.s || this.errors.e) return;
    if (m.allDay) {
      if (m.s != null || m.e != null) this.err('s', '終日の予定では開始・終了時刻を指定できません');
    } else {
      if (m.s == null) this.err('s', '開始時刻を指定してください');
      // 終了時刻は省略できる（「10:00〜」のように、開始だけ決まっている予定）
      if (m.s != null && m.e != null && m.s >= m.e) this.err('e', '終了時刻は開始時刻より後にしてください');
    }
  }
  throwIf() {
    if (Object.keys(this.errors).length)
      throw new HttpError(422, 'validation', '入力内容に誤りがあります', { fieldErrors: this.errors });
  }
}

export function requireObject(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'bad_request', 'リクエストの形式が不正です');
  return b;
}

export function parseIfMatch(req) {
  const h = req.get('If-Match');
  if (h == null) throw new HttpError(400, 'if_match_required', 'If-Match ヘッダ（version）が必要です');
  const n = Number(String(h).replace(/^W\//, '').replace(/"/g, '').trim());
  if (!Number.isInteger(n)) throw new HttpError(400, 'bad_request', 'If-Match の形式が不正です');
  return n;
}
