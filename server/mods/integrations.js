// 外部アプリ連携（Phase 4 共通部分）: 接続管理・外部用 API・Webhook 受信・候補の受信箱・ICS/CSV
import crypto from 'node:crypto';
import express from 'express';
import {
  wrap, sha256, V, CATS, STS, TZ, toUtc, dateOnly, fmtDate, fmtHm, addDays, isDate, isHm, requireObject,
} from '../util.js';

const PROVIDERS = ['custom', 'aws-study', 'kakeibo', 'movie', 'memo', 'work'];
const SCOPES = ['proposals:write', 'events:read', 'actuals:write'];
const DIRECTIONS = ['inbound', 'outbound', 'both'];
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const WH_TYPES = { 'event.created': 'create', 'event.updated': 'update', 'event.deleted': 'cancel', 'actual.recorded': 'actual' };
const SKEW = 300; // 秒

// ---- 署名鍵の暗号化（AES-256-GCM, 鍵 = SHA-256(APP_SECRET)）----
// 鍵は最初に使うときに作る（Workers では読み込み時に乱数を作れないため）
let KEY_ = null;
const keyOf = () => {
  if (KEY_) return KEY_;
  let sec = process.env.APP_SECRET;
  if (!sec) {
    sec = crypto.randomBytes(32).toString('hex');
    console.warn(JSON.stringify({ msg: 'APP_SECRET 未設定: 一時的な鍵を生成しました。再起動すると既存の Webhook 署名鍵は復号できません（本番では必須）' }));
  }
  return (KEY_ = crypto.createHash('sha256').update(sec).digest());
};
const enc = (plain) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyOf(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
};
const dec = (s) => {
  const b = Buffer.from(s, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', keyOf(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
};
const newToken = () => 'cpt_' + crypto.randomBytes(32).toString('base64url');
const newSecret = () => 'whsec_' + crypto.randomBytes(32).toString('base64url');
const isUuid = (s) => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);

// ---- 日時 ----
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const toLocal = (dt) => { const j = new Date(dt.getTime() + 9 * 3600e3); return { d: j.toISOString().slice(0, 10), hm: j.toISOString().slice(11, 16) }; };
const isoLocal = (d, hm) => `${d}T${hm}:00+09:00`;

export async function register(ctx) {
  const { priv, pub, prisma, HttpError } = ctx;
  const uid = (req) => req.userId ?? req.user?.id;
  const bump = (tx, ownerId) => tx.user.update({ where: { id: ownerId }, data: { changeSeq: { increment: 1 } } });

  // ================= 出力 =================
  const connOut = (c) => ({
    id: c.id, provider: c.provider, name: c.name, status: c.status, scopes: c.scopes, direction: c.direction,
    origins: (c.config && c.config.origins) || [], lastSuccessAt: c.lastSuccessAt && c.lastSuccessAt.toISOString(),
    lastError: c.lastError, createdAt: c.createdAt.toISOString(),
  });
  const propOut = (p, names = {}) => ({
    id: p.id, source: p.source, kind: p.kind, connectionId: p.connectionId, connectionName: names[p.connectionId] || null,
    externalId: p.externalId, targetId: p.targetId, state: p.state, payload: p.payload, createdAt: p.createdAt.toISOString(),
  });
  const eventOut = (r) => ({
    id: r.id, d: fmtDate(r.date), allDay: r.allDay, s: r.allDay ? null : fmtHm(r.startAt), e: r.allDay ? null : fmtHm(r.endAt),
    t: r.title, p: r.place, cat: r.cat, st: r.status, fixed: r.fixed, notes: r.notes, version: r.version, updatedAt: r.updatedAt.toISOString(),
  });

  // ================= 候補の正規化（spec §10 の候補 JSON → payload）=================
  function normalizeCandidate(b, { kind }) {
    const v = new V();
    v.str(b, 'externalId', { max: 200, required: true });
    v.str(b, 'source', { max: 100 });
    if (kind === 'cancel') { v.throwIf(); return { note: typeof b.notes === 'string' ? b.notes.slice(0, 500) : '' }; }
    const req = kind === 'create';
    v.str(b, 'title', { max: 200, required: req });
    v.str(b, 'place', { max: 200 }); v.str(b, 'notes', { max: 5000 });
    v.str(b, 'sourceUrl', { max: 1000 }); v.str(b, 'timezone', { max: 64 });
    v.oneOf(b, 'category', CATS, { required: req });
    if (typeof b.sourceUrl === 'string' && b.sourceUrl && !/^https:\/\//.test(b.sourceUrl)) v.err('sourceUrl', 'https:// で始まる URL を指定してください');
    const p = {};
    if (req || 'start' in b || 'end' in b) {
      const allDayIn = isDate(b.start);
      if (allDayIn) {
        p.d = b.start; p.allDay = true; p.s = null; p.e = null;
        if (b.end != null && !isDate(b.end)) v.err('end', '終日の場合は YYYY-MM-DD で指定してください');
      } else {
        if (typeof b.start !== 'string' || !ISO_RE.test(b.start) || Number.isNaN(new Date(b.start).getTime())) v.err('start', 'ISO 8601（オフセット付き）で指定してください');
        if (typeof b.end !== 'string' || !ISO_RE.test(b.end) || Number.isNaN(new Date(b.end).getTime())) v.err('end', 'ISO 8601（オフセット付き）で指定してください');
        if (!v.errors.start && !v.errors.end) {
          const s = toLocal(new Date(b.start)), e = toLocal(new Date(b.end));
          if (new Date(b.end) <= new Date(b.start)) v.err('end', '終了は開始より後にしてください');
          else if (s.d !== e.d) v.err('end', '日をまたぐ予定には対応していません（Asia/Tokyo で同じ日にしてください）');
          p.d = s.d; p.s = s.hm; p.e = e.hm; p.allDay = false;
        }
      }
    }
    v.throwIf();
    if ('title' in b) p.t = b.title;
    if ('place' in b) p.p = b.place;
    if ('category' in b) p.cat = b.category;
    if ('notes' in b) p.notes = b.notes;
    if (b.sourceUrl) p.sourceUrl = b.sourceUrl;
    p.timezone = typeof b.timezone === 'string' ? b.timezone : TZ;
    return p;
  }
  function normalizeActual(b) {
    const v = new V();
    v.str(b, 'externalId', { max: 200, required: true });
    v.str(b, 'eventKey', { max: 200 });
    v.date(b, 'date', { required: true });
    v.bool(b, 'done'); v.int(b, 'cost', { min: 0, max: 100000000, nullable: true });
    v.int(b, 'distanceM', { min: 0, max: 10000000, nullable: true });
    v.str(b, 'currency', { max: 3 }); v.str(b, 'note', { max: 2000 });
    for (const f of ['start', 'end']) if (b[f] != null && (typeof b[f] !== 'string' || !ISO_RE.test(b[f]))) v.err(f, 'ISO 8601（オフセット付き）で指定してください');
    v.throwIf();
    const o = { date: b.date, done: b.done ?? true };
    for (const f of ['eventKey', 'start', 'end', 'cost', 'distanceM', 'currency', 'note', 'title']) if (b[f] != null) o[f] = b[f];
    return o;
  }

  async function createProposal({ ownerId, connectionId, source, externalId, kind, targetId, payload }) {
    const dedupeKey = sha256([connectionId || source, externalId, kind, sha256(JSON.stringify(payload))].join('|'));
    const exist = await prisma.proposal.findUnique({ where: { ownerId_dedupeKey: { ownerId, dedupeKey } } });
    if (exist) return { created: false, p: exist };
    try {
      const p = await prisma.proposal.create({ data: { ownerId, connectionId, source, externalId, kind, targetId, payload, dedupeKey } });
      return { created: true, p };
    } catch (e) {
      if (e.code === 'P2002') return { created: false, p: await prisma.proposal.findUnique({ where: { ownerId_dedupeKey: { ownerId, dedupeKey } } }) };
      throw e;
    }
  }
  async function mappingFor(connectionId, externalId) {
    return prisma.externalMapping.findUnique({ where: { connectionId_externalId: { connectionId, externalId } } });
  }

  // ================= 接続管理（本人）=================
  const ownedConn = async (req) => {
    if (!isUuid(req.params.id)) throw new HttpError(404, 'not_found', '接続が見つかりません');
    const c = await prisma.connection.findFirst({ where: { id: req.params.id, ownerId: uid(req) } });
    if (!c) throw new HttpError(404, 'not_found', '接続が見つかりません');
    return c;
  };
  function validOrigins(v, b) {
    if (!('origins' in b)) return undefined;
    if (!Array.isArray(b.origins) || b.origins.length > 10) { v.err('origins', '配列（10件まで）で指定してください'); return undefined; }
    const out = [];
    for (const o of b.origins) {
      try { const u = new URL(o); if (u.origin !== o || !(u.protocol === 'https:' || u.hostname === 'localhost')) throw 0; out.push(o); }
      catch { v.err('origins', 'https://example.com の形（末尾スラッシュなし）で指定してください'); }
    }
    return out;
  }

  priv.get('/integrations', wrap(async (req, res) => {
    const list = await prisma.connection.findMany({ where: { ownerId: uid(req) }, orderBy: { createdAt: 'asc' } });
    res.json({
      connections: list.map(connOut),
      unsupported: [
        { provider: 'google', name: 'Google Calendar', status: 'disconnected', reason: '未実装（OAuth アプリの登録が必要）' },
        { provider: 'outlook', name: 'Outlook', status: 'disconnected', reason: '未実装（OAuth アプリの登録が必要）' },
        { provider: 'apple', name: 'Apple Calendar', status: 'disconnected', reason: '未実装（ICS の書き出し・取込を利用してください）' },
      ],
    });
  }));

  priv.post('/integrations', wrap(async (req, res) => {
    const b = requireObject(req.body);
    const v = new V();
    v.oneOf(b, 'provider', PROVIDERS, { required: true });
    v.str(b, 'name', { max: 100, required: true });
    v.oneOf(b, 'direction', DIRECTIONS);
    if (!Array.isArray(b.scopes) || !b.scopes.length || b.scopes.some((s) => !SCOPES.includes(s))) v.err('scopes', `次から1つ以上: ${SCOPES.join(', ')}`);
    const origins = validOrigins(v, b);
    v.throwIf();
    const token = newToken(), secret = newSecret();
    const c = await prisma.connection.create({ data: {
      ownerId: uid(req), provider: b.provider, name: b.name.trim(), status: 'verifying', scopes: [...new Set(b.scopes)],
      direction: b.direction || 'inbound', tokenHash: sha256(token), secretEnc: enc(secret), config: { origins: origins || [] },
    } });
    res.status(201).json({ connection: connOut(c), token, webhookSecret: secret, note: 'トークンと署名鍵はこの時だけ表示されます' });
  }));

  priv.patch('/integrations/:id', wrap(async (req, res) => {
    const c = await ownedConn(req);
    const b = requireObject(req.body);
    const v = new V();
    v.oneOf(b, 'status', ['active', 'paused']); v.str(b, 'name', { max: 100 });
    if ('scopes' in b && (!Array.isArray(b.scopes) || !b.scopes.length || b.scopes.some((s) => !SCOPES.includes(s)))) v.err('scopes', `次から1つ以上: ${SCOPES.join(', ')}`);
    const origins = validOrigins(v, b);
    v.throwIf();
    if (c.status === 'disconnected') throw new HttpError(422, 'disconnected', '解除済みの接続は変更できません');
    const data = {};
    if (b.status) data.status = b.status;
    if (b.name) data.name = b.name.trim();
    if (b.scopes) data.scopes = [...new Set(b.scopes)];
    if (origins) data.config = { ...(c.config || {}), origins };
    const u = await prisma.connection.update({ where: { id: c.id }, data });
    res.json(connOut(u));
  }));

  priv.post('/integrations/:id/rotate', wrap(async (req, res) => {
    const c = await ownedConn(req);
    if (c.status === 'disconnected') throw new HttpError(422, 'disconnected', '解除済みの接続です');
    const token = newToken(), secret = newSecret();
    const u = await prisma.connection.update({ where: { id: c.id }, data: { tokenHash: sha256(token), secretEnc: enc(secret) } });
    res.json({ connection: connOut(u), token, webhookSecret: secret, note: '古いトークンと署名鍵は無効になりました' });
  }));

  // 解除: トークン失効・pending 候補を rejected・?deleteMappings=1 で対応表も削除。解除済みをもう一度 DELETE すると記録ごと削除
  priv.delete('/integrations/:id', wrap(async (req, res) => {
    const c = await ownedConn(req);
    const ownerId = uid(req);
    if (c.status === 'disconnected') {
      await prisma.$transaction([
        prisma.webhookDelivery.deleteMany({ where: { ownerId, connectionId: c.id } }),
        prisma.connection.delete({ where: { id: c.id } }),
      ]);
      return res.status(204).end();
    }
    const del = req.query.deleteMappings === '1' || req.query.deleteMappings === 'true';
    await prisma.$transaction([
      prisma.connection.update({ where: { id: c.id }, data: { status: 'disconnected', tokenHash: null, secretEnc: null } }),
      prisma.proposal.updateMany({ where: { ownerId, connectionId: c.id, state: 'pending' }, data: { state: 'rejected' } }),
      ...(del ? [prisma.externalMapping.deleteMany({ where: { ownerId, connectionId: c.id } })] : []),
    ]);
    res.status(204).end();
  }));

  priv.get('/integrations/:id/deliveries', wrap(async (req, res) => {
    const c = await ownedConn(req);
    const list = await prisma.webhookDelivery.findMany({ where: { ownerId: uid(req), connectionId: c.id }, orderBy: { createdAt: 'desc' }, take: 50 });
    res.json({ deliveries: list.map((d) => ({ id: d.id, eventId: d.eventId, type: d.type, status: d.status, detail: d.detail, createdAt: d.createdAt.toISOString() })) });
  }));

  // ================= 外部アプリ用 API（Bearer）=================
  // CORS: Connection.config.origins に登録された origin のみ
  const cors = wrap(async (req, res, next) => {
    const origin = req.get('Origin');
    if (!origin) return next();
    // 接続は少数なので、origins の照合はアプリ側で行う（SQLite/D1 は JSON 配列の検索に対応していないため）
    const conns = await prisma.connection.findMany({ where: { status: { in: ['verifying', 'active'] } }, select: { id: true, config: true } });
    const hit = conns.find((c) => Array.isArray(c.config?.origins) && c.config.origins.includes(origin)) || null;
    if (hit) {
      res.set({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '600' });
      req.corsOk = true;
    }
    if (req.method === 'OPTIONS') return res.status(hit ? 204 : 403).end();
    next();
  });
  pub.use(['/proposals', '/events', '/actuals'], cors);

  const bearer = (scope) => wrap(async (req, _res, next) => {
    const m = /^Bearer\s+(\S+)$/.exec(req.get('Authorization') || '');
    if (!m) throw new HttpError(401, 'unauthorized', 'Authorization: Bearer <token> が必要です');
    const c = await prisma.connection.findUnique({ where: { tokenHash: sha256(m[1]) } });
    if (!c) throw new HttpError(401, 'unauthorized', 'トークンが無効です');
    if (c.status === 'paused') throw new HttpError(403, 'paused', 'この接続は停止中です');
    if (!['verifying', 'active'].includes(c.status)) throw new HttpError(403, 'inactive', 'この接続は利用できません');
    if (!c.scopes.includes(scope)) throw new HttpError(403, 'insufficient_scope', `scope ${scope} が許可されていません`);
    if (req.get('Origin') && !(c.config?.origins || []).includes(req.get('Origin'))) throw new HttpError(403, 'origin_not_allowed', 'この origin は登録されていません');
    req.conn = c;
    next();
  });
  const ok = (c) => prisma.connection.update({ where: { id: c.id }, data: { status: 'active', lastSuccessAt: new Date(), lastError: null } });

  pub.post('/proposals', bearer('proposals:write'), wrap(async (req, res) => {
    const b = requireObject(req.body);
    const c = req.conn;
    const kind = b.kind ?? 'create';
    if (!['create', 'update', 'cancel'].includes(kind)) throw new HttpError(422, 'validation', '入力内容に誤りがあります', { fieldErrors: { kind: 'create, update, cancel のいずれか' } });
    const payload = normalizeCandidate(b, { kind });
    let targetId = null;
    if (kind !== 'create') {
      const mp = await mappingFor(c.id, b.externalId);
      if (!mp) throw new HttpError(422, 'unknown_target', 'この externalId の予定はまだ登録されていません（先に create を承認してもらってください）');
      targetId = mp.localId;
    }
    const r = await createProposal({ ownerId: c.ownerId, connectionId: c.id, source: b.source || c.provider, externalId: b.externalId, kind, targetId, payload });
    await ok(c);
    res.status(r.created ? 201 : 200).json(propOut(r.p));
  }));

  pub.post('/actuals', bearer('actuals:write'), wrap(async (req, res) => {
    const b = requireObject(req.body);
    const c = req.conn;
    const payload = normalizeActual(b);
    const r = await createProposal({ ownerId: c.ownerId, connectionId: c.id, source: b.source || c.provider, externalId: b.externalId, kind: 'actual', targetId: null, payload });
    await ok(c);
    res.status(r.created ? 201 : 200).json(propOut(r.p));
  }));

  // 単発＋繰り返し展開済み。notes は返さない。最大 92 日
  async function expandEvents(ownerId, from, to) {
    const [evs, series] = await Promise.all([
      prisma.event.findMany({ where: { ownerId, deletedAt: null, date: { gte: dateOnly(from), lte: dateOnly(to) } }, orderBy: [{ date: 'asc' }, { startAt: 'asc' }] }),
      prisma.series.findMany({ where: { ownerId, deletedAt: null }, include: { exceptions: true } }),
    ]);
    const out = evs.map((r) => ({ id: r.id, seriesId: null, d: fmtDate(r.date), allDay: r.allDay, s: r.allDay ? null : fmtHm(r.startAt), e: r.allDay ? null : fmtHm(r.endAt), t: r.title, p: r.place, cat: r.cat, st: r.status }));
    for (const s of series) {
      const ex = Object.fromEntries(s.exceptions.map((x) => [fmtDate(x.date), x]));
      const f0 = fmtDate(s.fromDate), u0 = fmtDate(s.untilDate);
      for (let d = from; d <= to; d = addDays(d, 1)) {
        if (d < f0 || (u0 && d > u0)) continue;
        if (!s.days.includes(dateOnly(d).getUTCDay())) continue;
        const x = ex[d];
        if (x?.cancelled) continue;
        const o = { t: s.title, s: s.startTime, e: s.endTime, allDay: s.allDay, p: s.place, cat: s.cat, st: s.status, ...(x?.override || {}) };
        out.push({ id: `${s.id}:${d}`, seriesId: s.id, d, allDay: !!o.allDay, s: o.allDay ? null : o.s, e: o.allDay ? null : o.e, t: o.t, p: o.p, cat: o.cat, st: o.st });
      }
    }
    out.sort((a, b) => (a.d + (a.s || '')).localeCompare(b.d + (b.s || '')));
    return out.map((e) => ({ ...e, start: e.allDay ? e.d : isoLocal(e.d, e.s), end: e.allDay ? addDays(e.d, 1) : isoLocal(e.d, e.e), timezone: TZ }));
  }
  pub.get('/events', bearer('events:read'), wrap(async (req, res) => {
    const { from, to } = req.query;
    if (!isDate(from) || !isDate(to) || from > to) throw new HttpError(400, 'bad_request', 'from, to を YYYY-MM-DD で指定してください（from ≦ to）');
    if (addDays(from, 92) < to) throw new HttpError(422, 'range_too_large', '期間は 92 日以内にしてください');
    const events = await expandEvents(req.conn.ownerId, from, to);
    await ok(req.conn);
    if (req.query.work !== '1') return res.json({ events });
    // work=1: 勤務時間（期間内の月の基本と日ごとの指定）も返す。企業名は返さない
    const u = await prisma.user.findUnique({ where: { id: req.conn.ownerId }, select: { settings: true } });
    const w = u?.settings?.work || {}, work = { months: {}, days: {} };
    for (const [k, x] of Object.entries(w.months || {})) if (x && k >= from.slice(0, 7) && k <= to.slice(0, 7)) work.months[k] = { s: x.s, e: x.e, hol: !!x.hol };
    for (const [k, x] of Object.entries(w.days || {})) if (x && k >= from && k <= to) work.days[k] = x.off ? { off: true } : x.s ? { s: x.s, e: x.e } : { on: true };
    res.json({ events, work });
  }));

  // ================= Webhook 受信 =================
  pub.post('/webhooks/:connectionId', wrap(async (req, res) => {
    const id = req.params.connectionId;
    const c = isUuid(id) ? await prisma.connection.findUnique({ where: { id } }) : null;
    if (!c || !c.secretEnc) throw new HttpError(404, 'not_found', '接続が見つかりません');
    const fail = async (status, code, msg) => {
      await prisma.connection.update({ where: { id: c.id }, data: { lastError: `${code}: ${msg}` } });
      await prisma.webhookDelivery.create({ data: { ownerId: c.ownerId, connectionId: c.id, eventId: `rejected-${crypto.randomUUID()}`, type: '-', status: 'rejected', detail: code } }).catch(() => {});
      throw new HttpError(status, code, msg);
    };
    const ts = req.get('X-Calendar-Timestamp') || '';
    const sig = req.get('X-Calendar-Signature') || '';
    if (!/^\d{1,12}$/.test(ts)) await fail(401, 'bad_signature', 'X-Calendar-Timestamp が不正です');
    if (Math.abs(Date.now() / 1000 - Number(ts)) > SKEW) await fail(401, 'timestamp_skew', '時刻差が 5 分を超えています');
    if (!req.rawBody) await fail(400, 'bad_request', 'Content-Type: application/json の本文が必要です');
    let secret;
    try { secret = dec(c.secretEnc); } catch { await fail(500, 'secret_unavailable', '署名鍵を復号できません（APP_SECRET を確認してください）'); }
    const expect = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(ts + '.').update(req.rawBody).digest('hex'));
    const got = Buffer.from(sig);
    if (got.length !== expect.length || !crypto.timingSafeEqual(got, expect)) await fail(401, 'bad_signature', '署名が一致しません');
    if (c.status === 'paused') await fail(403, 'paused', 'この接続は停止中です');
    if (c.status === 'disconnected') await fail(403, 'inactive', 'この接続は利用できません');

    const b = requireObject(req.body);
    const v = new V();
    v.str(b, 'eventId', { max: 200, required: true }); v.oneOf(b, 'type', Object.keys(WH_TYPES), { required: true });
    v.str(b, 'resourceId', { max: 200, required: true });
    if (b.originConnectionId != null && b.originConnectionId !== c.id) v.err('originConnectionId', '接続 ID と一致しません');
    if (b.resourceVersion == null || !['string', 'number'].includes(typeof b.resourceVersion)) v.err('resourceVersion', '必須項目です');
    v.throwIf();
    const kind = WH_TYPES[b.type];
    const needScope = kind === 'actual' ? 'actuals:write' : 'proposals:write';
    if (!c.scopes.includes(needScope)) await fail(403, 'insufficient_scope', `scope ${needScope} が許可されていません`);

    // 重複 eventId
    const dup = await prisma.webhookDelivery.findUnique({ where: { connectionId_eventId: { connectionId: c.id, eventId: b.eventId } } });
    if (dup) return res.status(200).json({ status: 'duplicate', eventId: b.eventId });
    const log = (status, detail = '') => prisma.webhookDelivery.create({ data: { ownerId: c.ownerId, connectionId: c.id, eventId: b.eventId, type: b.type, status, detail } })
      .catch((e) => { if (e.code === 'P2002') return null; throw e; });

    const rv = String(b.resourceVersion);
    const mp = await mappingFor(c.id, b.resourceId);
    if (mp && mp.remoteVersion !== '' && cmpVer(rv, mp.remoteVersion) <= 0) {
      if (!(await log('stale', `resourceVersion ${rv} <= ${mp.remoteVersion}`))) return res.status(200).json({ status: 'duplicate', eventId: b.eventId });
      return res.status(200).json({ status: 'stale', eventId: b.eventId });
    }
    const data = { ...(b.data && typeof b.data === 'object' ? b.data : {}), externalId: b.resourceId };
    let payload, targetId = null;
    try {
      if (kind === 'actual') payload = normalizeActual(data);
      else {
        payload = normalizeCandidate(data, { kind });
        if (kind !== 'create') {
          if (!mp) throw new HttpError(422, 'unknown_target', 'この resourceId の予定はまだ登録されていません');
          targetId = mp.localId;
        }
      }
    } catch (e) {
      await log('rejected', e.code || 'invalid');
      throw e;
    }
    payload.resourceVersion = rv;
    if (!(await log('accepted'))) return res.status(200).json({ status: 'duplicate', eventId: b.eventId });
    const r = await createProposal({ ownerId: c.ownerId, connectionId: c.id, source: data.source || c.provider, externalId: b.resourceId, kind, targetId, payload });
    await ok(c);
    res.status(202).json({ status: 'accepted', eventId: b.eventId, proposalId: r.p.id });
  }));
  function cmpVer(a, b) {
    if (/^\d+$/.test(a) && /^\d+$/.test(b)) return Number(a) - Number(b);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  // ================= 受信箱（本人）=================
  const ownedProp = async (req) => {
    if (!isUuid(req.params.id)) throw new HttpError(404, 'not_found', '候補が見つかりません');
    const p = await prisma.proposal.findFirst({ where: { id: req.params.id, ownerId: uid(req) } });
    if (!p) throw new HttpError(404, 'not_found', '候補が見つかりません');
    return p;
  };
  const currentOf = async (p, ownerId) => {
    if (!p.targetId || !isUuid(p.targetId)) return null;
    const e = await prisma.event.findFirst({ where: { id: p.targetId, ownerId, deletedAt: null } });
    return e ? eventOut(e) : null;
  };

  priv.get('/proposals', wrap(async (req, res) => {
    const ownerId = uid(req);
    const state = req.query.state || 'pending';
    if (!['pending', 'approved', 'rejected'].includes(state)) throw new HttpError(400, 'bad_request', 'state は pending / approved / rejected');
    const [list, conns] = await Promise.all([
      prisma.proposal.findMany({ where: { ownerId, state }, orderBy: { createdAt: 'desc' }, take: 200 }),
      prisma.connection.findMany({ where: { ownerId }, select: { id: true, name: true } }),
    ]);
    const names = Object.fromEntries(conns.map((c) => [c.id, c.name]));
    const out = [];
    for (const p of list) out.push({ ...propOut(p, names), current: p.kind === 'update' || p.kind === 'cancel' ? await currentOf(p, ownerId) : null });
    res.json({ proposals: out });
  }));

  priv.get('/proposals/:id', wrap(async (req, res) => {
    const p = await ownedProp(req);
    res.json({ proposal: propOut(p), current: await currentOf(p, uid(req)) });
  }));

  priv.post('/proposals/:id/reject', wrap(async (req, res) => {
    const p = await ownedProp(req);
    if (p.state !== 'pending') throw new HttpError(409, 'not_pending', 'この候補は処理済みです');
    const u = await prisma.proposal.update({ where: { id: p.id }, data: { state: 'rejected' } });
    res.json(propOut(u));
  }));

  function validateEv(m) {
    const v = new V();
    v.date(m, 'd', { required: true }); v.bool(m, 'allDay'); v.hm(m, 's'); v.hm(m, 'e');
    v.str(m, 't', { max: 200, required: true }); v.str(m, 'p', { max: 200 });
    v.oneOf(m, 'cat', CATS, { required: true }); v.oneOf(m, 'st', STS); v.str(m, 'notes', { max: 5000 });
    v.timeRange(m); v.throwIf();
  }
  const evData = (m) => ({
    date: dateOnly(m.d), allDay: !!m.allDay, tz: TZ, startAt: m.allDay ? null : toUtc(m.d, m.s), endAt: m.allDay ? null : toUtc(m.d, m.e),
    title: m.t, place: m.p ?? '', cat: m.cat, status: m.st ?? 'confirmed', fixed: !!m.fixed, notes: m.notes ?? '',
  });
  const notesWithUrl = (pl) => [pl.notes || '', pl.sourceUrl ? `出典: ${pl.sourceUrl}` : ''].filter(Boolean).join('\n');

  priv.post('/proposals/:id/approve', wrap(async (req, res) => {
    const ownerId = uid(req);
    const p = await ownedProp(req);
    if (p.state !== 'pending') throw new HttpError(409, 'not_pending', 'この候補は処理済みです');
    const pl = p.payload || {};
    const result = await prisma.$transaction(async (tx) => {
      const claim = await tx.proposal.updateMany({ where: { id: p.id, state: 'pending' }, data: { state: 'approved' } });
      if (claim.count !== 1) throw new HttpError(409, 'not_pending', 'この候補は処理済みです');
      let localId = null, out = {};
      if (p.kind === 'create' && pl.series) {
        const sr = pl.series;
        const s = await tx.series.create({ data: {
          ownerId, title: pl.t, startTime: pl.allDay ? null : pl.s, endTime: pl.allDay ? null : pl.e, allDay: !!pl.allDay, tz: TZ, place: pl.p || '',
          cat: pl.cat, status: 'confirmed', notes: notesWithUrl(pl), days: sr.days, fromDate: dateOnly(pl.d), untilDate: sr.until ? dateOnly(sr.until) : null,
          rrule: `FREQ=WEEKLY;BYDAY=${[...sr.days].sort((a, b) => a - b).map((d) => BYDAY[d]).join(',')}` + (sr.until ? `;UNTIL=${sr.until.replace(/-/g, '')}` : ''),
        } });
        for (const d of sr.exdates || []) await tx.seriesException.create({ data: { ownerId, seriesId: s.id, date: dateOnly(d), cancelled: true } });
        localId = `series:${s.id}`; out = { seriesId: s.id };
      } else if (p.kind === 'create') {
        const m = { d: pl.d, allDay: !!pl.allDay, s: pl.s ?? null, e: pl.e ?? null, t: pl.t, p: pl.p || '', cat: pl.cat, st: 'confirmed', notes: notesWithUrl(pl) };
        validateEv(m);
        const e = await tx.event.create({ data: { ownerId, ...evData(m) } });
        localId = e.id; out = { event: eventOut(e) };
      } else if (p.kind === 'update' || p.kind === 'cancel') {
        const cur = p.targetId && isUuid(p.targetId) ? await tx.event.findFirst({ where: { id: p.targetId, ownerId, deletedAt: null } }) : null;
        if (!cur) throw new HttpError(404, 'target_not_found', '対象の予定が見つかりません（削除済みの可能性があります）');
        const m = { ...eventOut(cur) };
        if (p.kind === 'cancel') m.st = 'cancelled';
        else {
          for (const k of ['d', 'allDay', 's', 'e', 't', 'p', 'cat']) if (k in pl) m[k] = pl[k];
          if ('notes' in pl || pl.sourceUrl) m.notes = notesWithUrl(pl);
        }
        validateEv(m);
        const u = await tx.event.update({ where: { id: cur.id }, data: { ...evData(m), fixed: cur.fixed, version: { increment: 1 } } });
        localId = cur.id; out = { event: eventOut(u) };
      } else if (p.kind === 'actual') {
        let eventKey = pl.eventKey;
        if (!eventKey && p.connectionId) { const mp = await tx.externalMapping.findUnique({ where: { connectionId_externalId: { connectionId: p.connectionId, externalId: p.externalId } } }); if (mp) eventKey = mp.localId; }
        eventKey = eventKey || `ext:${p.connectionId || p.source}:${p.externalId}`;
        const data = {
          date: dateOnly(pl.date), startAt: pl.start ? new Date(pl.start) : null, endAt: pl.end ? new Date(pl.end) : null, done: pl.done !== false,
          cost: pl.cost ?? null, currency: pl.currency || 'JPY', distanceM: pl.distanceM ?? null, note: pl.note || '', source: p.source,
        };
        const a = await tx.actual.upsert({ where: { ownerId_eventKey: { ownerId, eventKey } }, create: { ownerId, eventKey, ...data }, update: { ...data, version: { increment: 1 } } });
        out = { actualId: a.id };
      }
      if (p.connectionId && p.externalId && localId) {
        await tx.externalMapping.upsert({
          where: { connectionId_externalId: { connectionId: p.connectionId, externalId: p.externalId } },
          create: { ownerId, connectionId: p.connectionId, externalId: p.externalId, localId, remoteVersion: pl.resourceVersion || '' },
          update: { localId, ...(pl.resourceVersion ? { remoteVersion: pl.resourceVersion } : {}) },
        });
      }
      await bump(tx, ownerId);
      return out;
    });
    res.json({ proposal: propOut({ ...p, state: 'approved' }), ...result });
  }));

  // ================= ICS 書き出し =================
  const icsEsc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function fold(line) {
    const buf = Buffer.from(line, 'utf8');
    if (buf.length <= 75) return line;
    const parts = []; let cur = ''; let n = 0; let limit = 75;
    for (const ch of line) {
      const l = Buffer.byteLength(ch);
      if (n + l > limit) { parts.push(cur); cur = ''; n = 0; limit = 74; }
      cur += ch; n += l;
    }
    parts.push(cur);
    return parts.join('\r\n ');
  }
  const dt = (d, hm) => `${d.replace(/-/g, '')}T${hm.replace(':', '')}00`;
  const stamp = (x) => x.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const VTZ = ['BEGIN:VTIMEZONE', 'TZID:Asia/Tokyo', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:JST', 'END:STANDARD', 'END:VTIMEZONE'];
  const timeLines = (d, allDay, s, e) => (allDay
    ? [`DTSTART;VALUE=DATE:${d.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(d, 1).replace(/-/g, '')}`]
    : [`DTSTART;TZID=Asia/Tokyo:${dt(d, s)}`, ...(e ? [`DTEND;TZID=Asia/Tokyo:${dt(d, e)}`] : [])]);
  const ST_MAP = { cancelled: 'CANCELLED', tentative: 'TENTATIVE' };

  priv.get('/export.ics', wrap(async (req, res) => {
    const ownerId = uid(req);
    const [evs, series] = await Promise.all([
      prisma.event.findMany({ where: { ownerId, deletedAt: null }, orderBy: { date: 'asc' } }),
      prisma.series.findMany({ where: { ownerId, deletedAt: null }, include: { exceptions: true } }),
    ]);
    const now = stamp(new Date());
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//calendar-planner//JA', 'CALSCALE:GREGORIAN', ...VTZ];
    const common = (r) => [`SUMMARY:${icsEsc(r.t)}`, ...(r.p ? [`LOCATION:${icsEsc(r.p)}`] : []), ...(r.notes ? [`DESCRIPTION:${icsEsc(r.notes)}`] : []), ...(r.url ? [`URL:${r.url}`] : []),
      `CATEGORIES:${icsEsc(r.cat)}`, `STATUS:${ST_MAP[r.st] || 'CONFIRMED'}`];
    for (const r of evs) {
      const o = eventOut(r);
      L.push('BEGIN:VEVENT', `UID:${r.id}@calendar-planner`, `DTSTAMP:${now}`, `LAST-MODIFIED:${stamp(r.updatedAt)}`, `SEQUENCE:${r.version - 1}`,
        ...timeLines(o.d, o.allDay, o.s, o.e), ...common(o), 'END:VEVENT');
    }
    for (const s of series) {
      if (!s.days.length) continue;
      let first = fmtDate(s.fromDate);
      for (let i = 0; i < 7 && !s.days.includes(dateOnly(first).getUTCDay()); i++) first = addDays(first, 1);
      const until = fmtDate(s.untilDate);
      if (until && first > until) continue;
      const base = { t: s.title, p: s.place, notes: s.notes, cat: s.cat, st: s.status };
      let rrule = `FREQ=WEEKLY;BYDAY=${[...s.days].sort((a, b) => a - b).map((d) => BYDAY[d]).join(',')}`;
      if (until) rrule += s.allDay ? `;UNTIL=${until.replace(/-/g, '')}` : `;UNTIL=${stamp(toUtc(until, '23:59'))}`;
      const uidS = `${s.id}@calendar-planner`;
      const exLine = (d) => (s.allDay ? `EXDATE;VALUE=DATE:${d.replace(/-/g, '')}` : `EXDATE;TZID=Asia/Tokyo:${dt(d, s.startTime)}`);
      L.push('BEGIN:VEVENT', `UID:${uidS}`, `DTSTAMP:${now}`, `SEQUENCE:${s.version - 1}`, ...timeLines(first, s.allDay, s.startTime, s.endTime), `RRULE:${rrule}`,
        ...s.exceptions.filter((x) => x.cancelled).map((x) => exLine(fmtDate(x.date))), ...common(base), 'END:VEVENT');
      for (const x of s.exceptions.filter((y) => !y.cancelled)) {
        const d = fmtDate(x.date);
        const o = { ...base, s: s.startTime, e: s.endTime, allDay: s.allDay, ...(x.override || {}) };
        L.push('BEGIN:VEVENT', `UID:${uidS}`, `DTSTAMP:${now}`,
          s.allDay ? `RECURRENCE-ID;VALUE=DATE:${d.replace(/-/g, '')}` : `RECURRENCE-ID;TZID=Asia/Tokyo:${dt(d, s.startTime)}`,
          ...timeLines(d, !!o.allDay, o.s, o.e), ...common(o), 'END:VEVENT');
      }
    }
    L.push('END:VCALENDAR');
    res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="calendar-planner.ics"' });
    res.send(L.map(fold).join('\r\n') + '\r\n');
  }));

  // ================= ICS 取込 → 候補 =================
  const icsUnesc = (s) => s.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
  function parseIcs(text) {
    const lines = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
    const out = []; let cur = null; let depth = 0;
    for (const ln of lines) {
      if (ln === 'BEGIN:VEVENT') { cur = { props: {} }; continue; }
      if (ln === 'END:VEVENT') { if (cur) out.push(cur); cur = null; continue; }
      if (/^BEGIN:/.test(ln) && cur) { depth++; continue; }
      if (/^END:/.test(ln) && cur && depth) { depth--; continue; }
      if (!cur || depth) continue;
      const m = /^([A-Za-z-]+)((?:;[^:]*)?):(.*)$/.exec(ln);
      if (!m) continue;
      const params = {};
      for (const p of m[2].split(';').filter(Boolean)) { const [k, ...v] = p.split('='); params[k.toUpperCase()] = v.join('=').replace(/^"|"$/g, ''); }
      const name = m[1].toUpperCase();
      (cur.props[name] ||= []).push({ params, value: m[3] });
    }
    return out;
  }
  function icsTime(prop, notes) {
    if (!prop) return null;
    const v = prop.value.trim();
    if (prop.params.VALUE === 'DATE' || /^\d{8}$/.test(v)) return { date: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`, allDay: true };
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
    if (!m) return null;
    let at;
    if (m[7]) at = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]));
    else {
      if (prop.params.TZID && prop.params.TZID !== 'Asia/Tokyo') notes.push(`TZID=${prop.params.TZID} は Asia/Tokyo として解釈しました`);
      at = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+09:00`);
    }
    const l = toLocal(at);
    return { date: l.d, hm: l.hm, allDay: false };
  }

  priv.post('/import/ics', express.text({ type: ['text/calendar', 'text/plain'], limit: '1mb' }), wrap(async (req, res) => {
    const ownerId = uid(req);
    if (typeof req.body !== 'string' || !/BEGIN:VCALENDAR/.test(req.body)) throw new HttpError(400, 'bad_request', 'text/calendar（ICS）の本文を送ってください');
    const vevents = parseIcs(req.body);
    if (vevents.length > 2000) throw new HttpError(422, 'too_many', 'VEVENT は 2000 件までです');
    let created = 0, duplicate = 0; const skipped = [];
    for (const ve of vevents) {
      const P = (k) => ve.props[k]?.[0];
      const notes = [];
      const uidv = P('UID')?.value || sha256(JSON.stringify(ve.props)).slice(0, 32);
      if (P('RECURRENCE-ID')) { skipped.push({ uid: uidv, reason: '繰り返しの個別変更（RECURRENCE-ID）は未対応' }); continue; }
      const st = icsTime(P('DTSTART'), notes);
      let en = icsTime(P('DTEND'), notes);
      const title = icsUnesc(P('SUMMARY')?.value || '(無題)').slice(0, 200);
      if (!st) { skipped.push({ uid: uidv, title, reason: 'DTSTART を解釈できません' }); continue; }
      const pl = { t: title, d: st.date, allDay: st.allDay, s: null, e: null, cat: 'life', timezone: TZ };
      if (!st.allDay) {
        pl.s = st.hm;
        if (en && !en.allDay && !(en.date === st.date && en.hm === st.hm)) { // 終了なし（DTEND が無い・開始と同じ）は「開始〜」の予定として取り込む
          if (en.date !== st.date) { notes.push('日をまたぐため終了を 23:59 にしました'); en = { date: st.date, hm: '23:59' }; }
          if (en.hm <= st.hm) { skipped.push({ uid: uidv, title, reason: '終了が開始以前です' }); continue; }
          pl.e = en.hm;
        }
      } else if (en && en.allDay && en.date > addDays(st.date, 1)) notes.push('複数日の終日予定は初日のみ取り込みます');
      const loc = P('LOCATION'); if (loc) pl.p = icsUnesc(loc.value).slice(0, 200);
      const url = P('URL')?.value; if (url && /^https?:\/\//i.test(url) && url.length <= 2000) pl.url = url;
      const desc = P('DESCRIPTION'); if (desc) pl.notes = icsUnesc(desc.value).slice(0, 4000);
      const cat = P('CATEGORIES')?.value?.toLowerCase(); if (CATS.includes(cat)) pl.cat = cat;
      const rr = P('RRULE')?.value;
      if (rr) {
        const kv = Object.fromEntries(rr.split(';').map((x) => x.split('=')));
        const okKeys = Object.keys(kv).every((k) => ['FREQ', 'BYDAY', 'UNTIL', 'WKST'].includes(k) || (k === 'INTERVAL' && kv[k] === '1'));
        const days = (kv.BYDAY || '').split(',').filter(Boolean).map((d) => BYDAY.indexOf(d));
        if (kv.FREQ === 'WEEKLY' && okKeys && days.length && days.every((d) => d >= 0)) {
          let until = null;
          if (kv.UNTIL) { const u = icsTime({ params: {}, value: kv.UNTIL }, notes); until = u ? u.date : null; }
          const exdates = [];
          for (const ex of ve.props.EXDATE || []) for (const one of ex.value.split(',')) { const t = icsTime({ params: ex.params, value: one }, notes); if (t) exdates.push(t.date); }
          pl.series = { days: [...new Set(days)].sort(), until, exdates };
        } else notes.push(`RRULE（${rr.slice(0, 80)}）は未対応のため単発として取り込みます`);
      }
      if (notes.length) pl.importNotes = [...new Set(notes)];
      const r = await createProposal({ ownerId, connectionId: null, source: 'ics', externalId: uidv.slice(0, 200), kind: 'create', targetId: null, payload: pl });
      if (r.created) created++; else duplicate++;
    }
    res.status(202).json({ created, duplicate, skipped, total: vevents.length });
  }));

  // ================= CSV 書き出し =================
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  priv.get('/export.csv', wrap(async (req, res) => {
    const ownerId = uid(req);
    const [evs, series] = await Promise.all([
      prisma.event.findMany({ where: { ownerId, deletedAt: null }, orderBy: [{ date: 'asc' }, { startAt: 'asc' }] }),
      prisma.series.findMany({ where: { ownerId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
    ]);
    const rows = [['id', '種別', '日付', '終日', '開始', '終了', 'タイトル', '場所', '分類', '状態', '繰り返し', 'メモ']];
    for (const r of evs) { const o = eventOut(r); rows.push([o.id, '単発', o.d, o.allDay ? '1' : '0', o.s, o.e, o.t, o.p, o.cat, o.st, '', o.notes]); }
    for (const s of series) rows.push([s.id, '繰り返し', fmtDate(s.fromDate), s.allDay ? '1' : '0', s.startTime, s.endTime, s.title, s.place, s.cat, s.status, s.rrule, s.notes]);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="calendar-planner.csv"' });
    res.send('\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n');
  }));
}
