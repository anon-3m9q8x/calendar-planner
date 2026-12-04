// 日付ごとの TODO（DayTodo）と、ホーム画面ウィジェット用の読み取り専用エンドポイント
import crypto from 'node:crypto';
import { wrap, V, requireObject, dateOnly, fmtDate, isDate, sha256, addDays } from '../util.js';
import { occurrences } from './notify.js';

const jstToday = () => fmtDate(new Date(Date.now() + 9 * 3600e3));

export async function register(ctx) {
  const { priv, pub, prisma, HttpError } = ctx;
  const uid = (req) => req.userId || (req.user && req.user.id);
  const bump = (ownerId) => prisma.user.update({ where: { id: ownerId }, data: { changeSeq: { increment: 1 } } });
  const out = (t) => ({ id: t.id, d: fmtDate(t.date), title: t.title, done: t.done, sort: t.sort });
  const mine = async (req) => {
    const t = await prisma.dayTodo.findFirst({ where: { id: String(req.params.id), ownerId: uid(req) } });
    if (!t) throw new HttpError(404, 'not_found', 'TODO が見つかりません');
    return t;
  };

  // ---------- TODO ----------
  priv.get('/daytodos', wrap(async (req, res) => {
    const { from, to } = req.query;
    if (!isDate(from) || !isDate(to) || from > to) throw new HttpError(400, 'bad_request', 'from / to（YYYY-MM-DD）を指定してください');
    if ((dateOnly(to) - dateOnly(from)) / 864e5 > 400) throw new HttpError(400, 'bad_request', '期間は400日以内にしてください');
    const items = await prisma.dayTodo.findMany({
      where: { ownerId: uid(req), date: { gte: dateOnly(from), lte: dateOnly(to) } },
      orderBy: [{ date: 'asc' }, { sort: 'asc' }, { createdAt: 'asc' }],
    });
    res.json({ items: items.map(out) });
  }));
  priv.post('/daytodos', wrap(async (req, res) => {
    const b = requireObject(req.body), v = new V();
    v.date(b, 'd', { required: true }); v.str(b, 'title', { required: true, max: 200 });
    v.throwIf();
    const ownerId = uid(req), date = dateOnly(b.d);
    const n = await prisma.dayTodo.count({ where: { ownerId, date } });
    if (n >= 100) throw new HttpError(422, 'validation', '1日の TODO は100件までです');
    const t = await prisma.dayTodo.create({ data: { ownerId, date, title: b.title.trim(), sort: n } });
    await bump(ownerId);
    res.status(201).json(out(t));
  }));
  priv.patch('/daytodos/:id', wrap(async (req, res) => {
    const b = requireObject(req.body), v = new V();
    v.str(b, 'title', { max: 200 }); v.bool(b, 'done'); v.date(b, 'd');
    if ('title' in b && !String(b.title || '').trim()) v.err('title', '内容が空です');
    v.throwIf();
    const cur = await mine(req), data = {};
    if ('title' in b) data.title = b.title.trim();
    if ('done' in b) data.done = b.done;
    if ('d' in b) data.date = dateOnly(b.d);
    const t = await prisma.dayTodo.update({ where: { id: cur.id }, data });
    await bump(cur.ownerId);
    res.json(out(t));
  }));
  priv.delete('/daytodos/:id', wrap(async (req, res) => {
    const cur = await mine(req);
    await prisma.dayTodo.delete({ where: { id: cur.id } });
    await bump(cur.ownerId);
    res.status(204).end();
  }));

  // ---------- ウィジェット用トークン（読み取り専用・1人1つ） ----------
  priv.get('/widget', wrap(async (req, res) => {
    const w = await prisma.widgetToken.findUnique({ where: { ownerId: uid(req) } });
    res.json({ enabled: !!w, createdAt: w && w.createdAt.toISOString(), lastUsed: w && w.lastUsed && w.lastUsed.toISOString() });
  }));
  priv.post('/widget', wrap(async (req, res) => {
    const ownerId = uid(req), token = 'cpw_' + crypto.randomBytes(32).toString('base64url');
    await prisma.widgetToken.upsert({ where: { ownerId }, create: { ownerId, tokenHash: sha256(token) }, update: { tokenHash: sha256(token), createdAt: new Date(), lastUsed: null } });
    res.status(201).json({ token }); // 平文はこの1回だけ返す
  }));
  priv.delete('/widget', wrap(async (req, res) => {
    await prisma.widgetToken.deleteMany({ where: { ownerId: uid(req) } });
    res.status(204).end();
  }));

  const widgetOwner = async (req) => {
    const h = req.get('Authorization') || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : String(req.query.k || '');
    if (!/^cpw_[A-Za-z0-9_-]{20,100}$/.test(tok)) throw new HttpError(401, 'unauthorized', 'ウィジェットのキーが正しくありません');
    const w = await prisma.widgetToken.findUnique({ where: { tokenHash: sha256(tok) } });
    if (!w) throw new HttpError(401, 'unauthorized', 'ウィジェットのキーが無効です。アプリの設定で作り直してください');
    prisma.widgetToken.update({ where: { id: w.id }, data: { lastUsed: new Date() } }).catch(() => {});
    return w.ownerId;
  };
  const widgetData = async (ownerId) => {
    const d = jstToday(), d2 = addDays(d, 1);
    const [byDay, todos] = await Promise.all([
      occurrences(prisma, ownerId, [d, d2]),
      prisma.dayTodo.findMany({ where: { ownerId, date: dateOnly(d) }, orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] }),
    ]);
    const ev = (o) => ({ s: o.s, e: o.e, allDay: o.allDay, t: o.t, p: o.p, fp: o.fp });
    return { date: d, now: new Date().toISOString(), events: (byDay[d] || []).map(ev), tomorrow: (byDay[d2] || []).map(ev), todos: todos.map(out) };
  };

  pub.get('/widget', wrap(async (req, res) => {
    res.json(await widgetData(await widgetOwner(req)));
  }));

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  pub.get('/widget.html', wrap(async (req, res) => {
    let body;
    try {
      const w = await widgetData(await widgetOwner(req));
      const nowHm = new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16);
      const rest = w.events.filter((e) => e.allDay || !e.e || e.e > nowHm);
      const [y, m, dd] = w.date.split('-').map(Number), wd = '日月火水木金土'[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()];
      body = `<header><b>${m}月${dd}日（${wd}）</b><span>${nowHm} 更新</span></header>
<h2>予定</h2><ul>${rest.map((e) => `<li><span class="t">${e.allDay ? '終日' : esc(e.s)}</span><span>${esc(e.t)}${e.p ? `<small>${e.fp ? esc(e.fp) + ' → ' : ''}${esc(e.p)}</small>` : ''}</span></li>`).join('') || '<li class="none">この後の予定はありません</li>'}</ul>
<h2>TODO</h2><ul>${w.todos.map((t) => `<li class="${t.done ? 'done' : ''}"><span class="t">${t.done ? '✓' : '□'}</span><span>${esc(t.title)}</span></li>`).join('') || '<li class="none">TODO はありません</li>'}</ul>`;
    } catch (e) {
      res.status(e.status || 500);
      body = `<p class="none">${esc(e.status ? e.message : '読み込めませんでした')}</p>`;
    }
    res.type('html').send(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="600"><title>今日</title>
<style>:root{--bg:#F8F8F8;--fg:#111;--sub:#5E5E5E;--line:#E2E2E2;--acc:#1F4FD8}@media (prefers-color-scheme:dark){:root{--bg:#101010;--fg:#EDEDED;--sub:#A3A3A3;--line:#2C2C2C;--acc:#8FA8FF}}
*{box-sizing:border-box}body{margin:0;padding:12px 14px;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Hiragino Sans",sans-serif}
header{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid var(--fg);padding-bottom:4px}header span{color:var(--sub);font-size:12px}
h2{font-size:12px;color:var(--sub);font-weight:400;margin:10px 0 2px}ul{list-style:none;margin:0;padding:0}li{display:grid;grid-template-columns:44px 1fr;gap:6px;padding:4px 0;border-bottom:1px solid var(--line)}
.t{font-variant-numeric:tabular-nums;color:var(--acc)}small{display:block;color:var(--sub);font-size:12px}.done span{color:var(--sub)}.done span:last-child{text-decoration:line-through}.none{display:block;color:var(--sub)}</style></head><body>${body}</body></html>`);
  }));
}
