// 実績（Actual）と TODO（User.settings.todos）
import { wrap, V, requireObject, toUtc, dateOnly, fmtDate, fmtHm, isDate, isHm } from '../util.js';

const KEY_RE = /^[0-9a-zA-Z_-]{1,80}(@\d{4}-\d{2}-\d{2})?$/;
const CUR_RE = /^[A-Z]{3}$/;

export async function register(ctx) {
  const { priv, prisma, HttpError } = ctx;
  const uid = (req) => req.userId || (req.user && req.user.id);
  const bump = (ownerId) => prisma.user.update({ where: { id: ownerId }, data: { changeSeq: { increment: 1 } } });
  const out = (a) => ({
    eventKey: a.eventKey, date: fmtDate(a.date), s: a.startAt ? fmtHm(a.startAt) : null, e: a.endAt ? fmtHm(a.endAt) : null,
    done: a.done, cost: a.cost, currency: a.currency, distanceM: a.distanceM, note: a.note, source: a.source, version: a.version,
  });
  const key = (req) => {
    const k = String(req.params.eventKey || '');
    if (!KEY_RE.test(k)) throw new HttpError(400, 'bad_request', 'eventKey の形式が不正です');
    return k;
  };
  const ifMatch = (req) => {
    const h = req.get('If-Match'); if (h == null) return null;
    const n = Number(String(h).replace(/^W\//, '').replace(/"/g, '').trim());
    if (!Number.isInteger(n)) throw new HttpError(400, 'bad_request', 'If-Match の形式が不正です');
    return n;
  };

  priv.get('/actuals', wrap(async (req, res) => {
    const { from, to } = req.query;
    if (!isDate(from) || !isDate(to) || from > to) throw new HttpError(400, 'bad_request', 'from / to（YYYY-MM-DD）を指定してください');
    if ((dateOnly(to) - dateOnly(from)) / 864e5 > 400) throw new HttpError(400, 'bad_request', '期間は400日以内にしてください');
    const rows = await prisma.actual.findMany({ where: { ownerId: uid(req), date: { gte: dateOnly(from), lte: dateOnly(to) } }, orderBy: { date: 'asc' } });
    res.json({ items: rows.map(out) });
  }));

  priv.put('/actuals/:eventKey', wrap(async (req, res) => {
    const ownerId = uid(req), eventKey = key(req), b = requireObject(req.body), v = new V();
    v.date(b, 'date', { required: true });
    for (const f of ['s', 'e']) if (b[f] != null && !isHm(b[f])) v.err(f, 'HH:MM で指定してください');
    if (b.s != null && b.e != null && isHm(b.s) && isHm(b.e) && b.s >= b.e) v.err('e', '終了は開始より後にしてください');
    v.bool(b, 'done', { required: true });
    v.int(b, 'cost', { min: 0, max: 10000000, nullable: true });
    v.int(b, 'distanceM', { min: 0, max: 2000000, nullable: true });
    v.str(b, 'note', { max: 1000 });
    if ('currency' in b && (typeof b.currency !== 'string' || !CUR_RE.test(b.currency))) v.err('currency', '3文字の通貨コード（例 JPY）で指定してください');
    const at = eventKey.indexOf('@');
    if (at > 0 && isDate(b.date) && eventKey.slice(at + 1) !== b.date) v.err('date', 'eventKey の日付と一致しません');
    v.throwIf();
    const data = {
      date: dateOnly(b.date), startAt: b.s ? toUtc(b.date, b.s) : null, endAt: b.e ? toUtc(b.date, b.e) : null,
      done: b.done, cost: b.cost ?? null, currency: b.currency || 'JPY', distanceM: b.distanceM ?? null, note: b.note || '',
    };
    const want = ifMatch(req);
    const r = await prisma.$transaction(async (tx) => {
      const cur = await tx.actual.findUnique({ where: { ownerId_eventKey: { ownerId, eventKey } } });
      if (want != null && (cur ? cur.version : 0) !== want)
        throw new HttpError(409, 'conflict', '他の変更と競合しました。最新の内容を確認してください', { current: cur ? out(cur) : null });
      const row = cur
        ? await tx.actual.update({ where: { id: cur.id }, data: { ...data, version: { increment: 1 } } })
        : await tx.actual.create({ data: { ...data, ownerId, eventKey } });
      await tx.user.update({ where: { id: ownerId }, data: { changeSeq: { increment: 1 } } });
      return row;
    });
    res.json(out(r));
  }));

  priv.delete('/actuals/:eventKey', wrap(async (req, res) => {
    const ownerId = uid(req), eventKey = key(req);
    const cur = await prisma.actual.findUnique({ where: { ownerId_eventKey: { ownerId, eventKey } } });
    if (!cur) throw new HttpError(404, 'not_found', '見つかりません');
    const want = ifMatch(req);
    if (want != null && want !== cur.version) throw new HttpError(409, 'conflict', '他の変更と競合しました', { current: out(cur) });
    await prisma.actual.delete({ where: { id: cur.id } });
    await bump(ownerId);
    res.status(204).end();
  }));

  // ---- TODO ----
  const settingsOf = async (ownerId) => {
    const u = await prisma.user.findUnique({ where: { id: ownerId }, select: { settings: true } });
    return (u && u.settings && typeof u.settings === 'object' && !Array.isArray(u.settings)) ? u.settings : {};
  };
  priv.get('/todos', wrap(async (req, res) => {
    const s = await settingsOf(uid(req));
    res.json({ items: Array.isArray(s.todos) ? s.todos : [] });
  }));
  priv.put('/todos', wrap(async (req, res) => {
    const ownerId = uid(req), b = requireObject(req.body);
    const items = b.items;
    if (!Array.isArray(items)) throw new HttpError(400, 'bad_request', 'items（配列）を指定してください');
    if (items.length > 100) throw new HttpError(422, 'validation', 'TODO は100件までです', { fieldErrors: { items: '100件以内にしてください' } });
    const fe = {}, clean = items.map((t, i) => {
      const v = new V();
      if (!t || typeof t !== 'object') { fe[i] = '形式が不正です'; return null; }
      v.str(t, 'id', { required: true, max: 40 }); v.str(t, 'title', { required: true, max: 100 });
      v.int(t, 'minutes', { min: 5, max: 1440, required: true }); v.int(t, 'priority', { min: 1, max: 3, required: true });
      if (t.due != null) v.date(t, 'due'); if (t.place != null) v.str(t, 'place', { max: 100 });
      if (Object.keys(v.errors).length) { fe[i] = Object.values(v.errors)[0]; return null; }
      return { id: t.id, title: t.title.trim(), minutes: t.minutes, due: t.due || null, priority: t.priority, place: t.place ? t.place.trim() : null };
    });
    if (Object.keys(fe).length) throw new HttpError(422, 'validation', '入力内容に誤りがあります', { fieldErrors: fe });
    const s = await settingsOf(ownerId);
    await prisma.user.update({ where: { id: ownerId }, data: { settings: { ...s, todos: clean }, changeSeq: { increment: 1 } } });
    res.json({ items: clean });
  }));
}
