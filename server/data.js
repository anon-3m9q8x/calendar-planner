import express from 'express';
import { Prisma } from '@prisma/client';
import {
  prisma, HttpError, wrap, V, requireObject, parseIfMatch,
  CATS, STS, MARKS, MARK_RE, KINDS, MODES, SORTS, TZ, toUtc, dateOnly, fmtDate, fmtHm, addDays,
} from './util.js';

export const DEFAULT_SETTINGS = { depPrep: 5, arrPrep: 5, buffer: 10, sort: 'fast' };
const router = express.Router();

// ---------- mappers ----------
const eventOut = (r) => ({
  id: r.id, d: fmtDate(r.date), allDay: r.allDay,
  s: r.allDay ? null : fmtHm(r.startAt), e: r.allDay ? null : fmtHm(r.endAt),
  t: r.title, p: r.place, fp: r.fromPlace, rfp: r.returnFrom, url: r.url, mark: r.mark, trip: r.trip ?? null, tb: r.travelBefore, ta: r.travelAfter, tbs: r.travelBeforeFrom, tbe: r.travelBeforeTo, tas: r.travelAfterFrom, tae: r.travelAfterTo, cat: r.cat, st: r.status, fixed: r.fixed, gp: r.inGap, notes: r.notes,
  version: r.version, updatedAt: r.updatedAt.toISOString(),
});
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const makeRrule = (days, until) =>
  `FREQ=WEEKLY;BYDAY=${[...days].sort((a, b) => a - b).map((d) => BYDAY[d]).join(',')}` +
  (until ? `;UNTIL=${until.replace(/-/g, '')}` : '');
const seriesOut = (r) => {
  const ex = {};
  for (const x of r.exceptions || []) ex[fmtDate(x.date)] = x.cancelled ? { cancelled: true } : x.override;
  return {
    id: r.id, t: r.title, s: r.allDay ? null : r.startTime, e: r.allDay ? null : r.endTime, allDay: r.allDay,
    p: r.place, fp: r.fromPlace, rfp: r.returnFrom, url: r.url, mark: r.mark, trip: r.trip ?? null, tb: r.travelBefore, ta: r.travelAfter, tbs: r.travelBeforeFrom, tbe: r.travelBeforeTo, tas: r.travelAfterFrom, tae: r.travelAfterTo, cat: r.cat, st: r.status, fixed: r.fixed, gp: r.inGap, notes: r.notes, days: r.days,
    from: fmtDate(r.fromDate), until: fmtDate(r.untilDate), rrule: r.rrule, ex,
    version: r.version, updatedAt: r.updatedAt.toISOString(),
  };
};
const placeOut = (r) => ({ id: r.id, name: r.name, kind: r.kind, address: r.address, isHome: r.isHome, version: r.version, updatedAt: r.updatedAt.toISOString() });
const routeOut = (r) => ({ id: r.id, a: r.a, b: r.b, mode: r.mode, min: r.min, tr: r.tr, walk: r.walk, fare: r.fare, freq: r.freq, note: r.note, version: r.version, updatedAt: r.updatedAt.toISOString() });

// ---------- helpers ----------
const bump = (tx, ownerId) => tx.user.update({ where: { id: ownerId }, data: { changeSeq: { increment: 1 } } });

async function idempotent(req, res, fn) {
  const key = req.get('Idempotency-Key');
  const ownerId = req.userId;
  if (key) {
    if (key.length > 200) throw new HttpError(400, 'bad_request', 'Idempotency-Key が長すぎます');
    const hit = await prisma.idempotencyKey.findUnique({ where: { key_ownerId: { key, ownerId } } });
    if (hit && hit.expiresAt > new Date()) return res.status(hit.status).json(hit.response);
    if (hit) await prisma.idempotencyKey.delete({ where: { id: hit.id } });
  }
  const { status, body } = await fn();
  if (key) {
    try {
      await prisma.idempotencyKey.create({ data: { key, ownerId, status, response: body, expiresAt: new Date(Date.now() + 24 * 3600e3) } });
    } catch { /* 競合時は先勝ち */ }
  }
  res.status(status).json(body);
}

async function findOwned(model, id, ownerId, include) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, 'not_found', '見つかりません');
  const r = await prisma[model].findFirst({ where: { id, ownerId, deletedAt: null }, include });
  if (!r) throw new HttpError(404, 'not_found', '見つかりません');
  return r;
}
const conflict = (current) => new HttpError(409, 'conflict', '他の変更と競合しました。最新の内容を確認してください', { current });

// ---------- bootstrap / changes ----------
router.get('/bootstrap', wrap(async (req, res) => {
  const ownerId = req.userId;
  const [user, events, series, places, routes, daytodos, annivs] = await Promise.all([
    prisma.user.findUnique({ where: { id: ownerId } }),
    prisma.event.findMany({ where: { ownerId, deletedAt: null }, orderBy: [{ date: 'asc' }, { startAt: 'asc' }] }),
    prisma.series.findMany({ where: { ownerId, deletedAt: null }, include: { exceptions: true }, orderBy: { createdAt: 'asc' } }),
    prisma.place.findMany({ where: { ownerId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
    prisma.route.findMany({ where: { ownerId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
    prisma.dayTodo.findMany({ where: { ownerId }, orderBy: [{ date: 'asc' }, { sort: 'asc' }, { createdAt: 'asc' }], take: 3000 }),
    prisma.anniversary.findMany({ where: { ownerId }, orderBy: [{ month: 'asc' }, { day: 'asc' }, { createdAt: 'asc' }] }),
  ]);
  res.json({
    annivs: annivs.map((a) => ({ id: a.id, title: a.title, kind: a.kind, mo: a.month, day: a.day, year: a.year })),
    daytodos: daytodos.map((t) => ({ id: t.id, d: fmtDate(t.date), title: t.title, done: t.done, sort: t.sort })),
    events: events.map(eventOut), series: series.map(seriesOut), places: places.map(placeOut), routes: routes.map(routeOut),
    settings: { ...DEFAULT_SETTINGS, ...(user.settings || {}) }, cursor: user.changeSeq,
  });
}));

router.get('/changes', wrap(async (req, res) => {
  const c = Number(req.query.cursor);
  if (req.query.cursor == null || !Number.isInteger(c)) throw new HttpError(400, 'bad_request', 'cursor を整数で指定してください');
  const user = await prisma.user.findUnique({ where: { id: req.userId } });
  res.json({ changed: user.changeSeq !== c, cursor: user.changeSeq });
}));

// ---------- events ----------
function validateEvent(b, cur) {
  const v = new V();
  const req = !cur;
  v.date(b, 'd', { required: req });
  v.bool(b, 'allDay');
  v.hm(b, 's'); v.hm(b, 'e');
  v.str(b, 't', { max: 200, required: req });
  v.str(b, 'p', { max: 200 }); v.str(b, 'fp', { max: 200 }); v.str(b, 'rfp', { max: 200 }); v.url(b, 'url'); v.mark(b, 'mark'); v.trip(b, 'trip'); v.int(b, 'tb', { max: 600 }); v.int(b, 'ta', { max: 600 }); v.trvRange(b);
  v.oneOf(b, 'cat', CATS, { required: req });
  v.oneOf(b, 'st', STS);
  v.bool(b, 'fixed'); v.bool(b, 'gp');
  v.str(b, 'notes', { max: 5000 });
  const m = { ...cur, ...b };
  if (b.allDay === true && !('s' in b)) m.s = null;
  if (b.allDay === true && !('e' in b)) m.e = null;
  v.timeRange(m);
  v.throwIf();
  return m;
}
const eventData = (m) => ({
  date: dateOnly(m.d), allDay: !!m.allDay, tz: TZ,
  startAt: m.allDay ? null : toUtc(m.d, m.s), endAt: m.allDay ? null : toUtc(m.d, m.e),
  title: m.t, place: m.p ?? '', fromPlace: m.fp ?? '', returnFrom: m.rfp ?? '', url: m.url ?? '', mark: m.mark ?? '', trip: m.trip ?? Prisma.JsonNull, travelBefore: m.tb ?? 0, travelAfter: m.ta ?? 0, travelBeforeFrom: m.tbs ?? '', travelBeforeTo: m.tbe ?? '', travelAfterFrom: m.tas ?? '', travelAfterTo: m.tae ?? '', cat: m.cat, status: m.st ?? 'confirmed', fixed: !!m.fixed, inGap: !!m.gp, notes: m.notes ?? '',
});

router.post('/events', wrap(async (req, res) => {
  const b = requireObject(req.body);
  const m = validateEvent(b, null);
  await idempotent(req, res, async () => {
    const r = await prisma.$transaction(async (tx) => {
      await bump(tx, req.userId);
      return tx.event.create({ data: { ownerId: req.userId, ...eventData(m) } });
    });
    return { status: 201, body: eventOut(r) };
  });
}));

router.patch('/events/:id', wrap(async (req, res) => {
  const b = requireObject(req.body);
  const ver = parseIfMatch(req);
  const cur = await findOwned('event', req.params.id, req.userId);
  if (cur.version !== ver) throw conflict(eventOut(cur));
  const m = validateEvent(b, eventOut(cur));
  const r = await prisma.$transaction(async (tx) => {
    const u = await tx.event.updateMany({ where: { id: cur.id, version: ver }, data: { ...eventData(m), version: { increment: 1 } } });
    if (u.count !== 1) return null;
    await bump(tx, req.userId);
    return tx.event.findUnique({ where: { id: cur.id } });
  });
  if (!r) throw conflict(eventOut(await prisma.event.findUnique({ where: { id: cur.id } })));
  res.json(eventOut(r));
}));

async function softDelete(model, req, res) {
  const cur = await findOwned(model, req.params.id, req.userId);
  if (req.get('If-Match') != null && parseIfMatch(req) !== cur.version) throw conflict(cur);
  await prisma.$transaction(async (tx) => {
    await tx[model].update({ where: { id: cur.id }, data: { deletedAt: new Date(), version: { increment: 1 } } });
    await bump(tx, req.userId);
  });
  res.status(204).end();
}
router.delete('/events/:id', wrap((req, res) => softDelete('event', req, res)));

// ---------- series ----------
const OVERRIDE_KEYS = ['t', 's', 'e', 'p', 'fp', 'rfp', 'url', 'mark', 'trip', 'tb', 'ta', 'tbs', 'tbe', 'tas', 'tae', 'cat', 'st', 'fixed', 'gp', 'notes', 'allDay'];
function validateSeries(b, cur) {
  const v = new V();
  const req = !cur;
  v.str(b, 't', { max: 200, required: req });
  v.bool(b, 'allDay'); v.hm(b, 's'); v.hm(b, 'e');
  v.str(b, 'p', { max: 200 }); v.str(b, 'fp', { max: 200 }); v.str(b, 'rfp', { max: 200 }); v.url(b, 'url'); v.mark(b, 'mark'); v.trip(b, 'trip'); v.int(b, 'tb', { max: 600 }); v.int(b, 'ta', { max: 600 }); v.trvRange(b);
  v.oneOf(b, 'cat', CATS, { required: req });
  v.oneOf(b, 'st', STS);
  v.bool(b, 'fixed'); v.bool(b, 'gp');
  v.str(b, 'notes', { max: 5000 });
  if ('days' in b || req) {
    const d = b.days;
    if (!Array.isArray(d) || !d.length || d.length > 7 || d.some((x) => !Number.isInteger(x) || x < 0 || x > 6) || new Set(d).size !== d.length)
      v.err('days', '曜日は 0〜6（0=日）の重複のない配列で1つ以上指定してください');
  }
  v.date(b, 'from', { required: req });
  v.date(b, 'until', { nullable: true });
  for (const k of ['rrule', 'ex', 'id', 'version']) if (k in b) v.err(k, 'この項目は変更できません');
  const m = { ...cur, ...b };
  if (b.allDay === true && !('s' in b)) m.s = null;
  if (b.allDay === true && !('e' in b)) m.e = null;
  v.timeRange(m);
  if (!v.errors.from && !v.errors.until && m.until && m.from && m.until < m.from) v.err('until', '終了日は開始日以降にしてください');
  v.throwIf();
  return m;
}
const seriesData = (m) => ({
  title: m.t, startTime: m.allDay ? null : m.s, endTime: m.allDay ? null : m.e, allDay: !!m.allDay, tz: TZ,
  place: m.p ?? '', fromPlace: m.fp ?? '', returnFrom: m.rfp ?? '', url: m.url ?? '', mark: m.mark ?? '', trip: m.trip ?? Prisma.JsonNull, travelBefore: m.tb ?? 0, travelAfter: m.ta ?? 0, travelBeforeFrom: m.tbs ?? '', travelBeforeTo: m.tbe ?? '', travelAfterFrom: m.tas ?? '', travelAfterTo: m.tae ?? '', cat: m.cat, status: m.st ?? 'confirmed', fixed: !!m.fixed, inGap: !!m.gp, notes: m.notes ?? '',
  days: [...m.days].sort((a, b) => a - b), fromDate: dateOnly(m.from), untilDate: m.until ? dateOnly(m.until) : null,
  rrule: makeRrule(m.days, m.until),
});
const SINC = { exceptions: { orderBy: { date: 'asc' } } };

router.post('/series', wrap(async (req, res) => {
  const b = requireObject(req.body);
  const m = validateSeries(b, null);
  await idempotent(req, res, async () => {
    const r = await prisma.$transaction(async (tx) => {
      await bump(tx, req.userId);
      return tx.series.create({ data: { ownerId: req.userId, ...seriesData(m) }, include: SINC });
    });
    return { status: 201, body: seriesOut(r) };
  });
}));

async function lockSeries(req) {
  const ver = parseIfMatch(req);
  const cur = await findOwned('series', req.params.id, req.userId, SINC);
  if (cur.version !== ver) throw conflict(seriesOut(cur));
  return { cur, ver };
}
async function versionedSeriesTx(cur, ver, ownerId, fn) {
  const r = await prisma.$transaction(async (tx) => {
    const u = await tx.series.updateMany({ where: { id: cur.id, version: ver }, data: { version: { increment: 1 } } });
    if (u.count !== 1) return null;
    await bump(tx, ownerId);
    return fn(tx);
  });
  if (!r) throw conflict(seriesOut(await prisma.series.findUnique({ where: { id: cur.id }, include: SINC })));
  return r;
}

router.patch('/series/:id', wrap(async (req, res) => {
  const b = requireObject(req.body);
  const { cur, ver } = await lockSeries(req);
  const m = validateSeries(b, seriesOut(cur));
  const r = await versionedSeriesTx(cur, ver, req.userId, (tx) =>
    tx.series.update({ where: { id: cur.id }, data: seriesData(m), include: SINC }));
  res.json(seriesOut(r));
}));

function validateException(b) {
  const v = new V();
  if (b.cancelled === true) {
    if (Object.keys(b).some((k) => k !== 'cancelled')) v.err('cancelled', '取消の場合は他の項目を指定できません');
    v.throwIf();
    return { cancelled: true, override: {} };
  }
  for (const k of Object.keys(b)) if (!OVERRIDE_KEYS.includes(k)) v.err(k, 'この項目は指定できません');
  v.str(b, 't', { max: 200 }); v.hm(b, 's'); v.hm(b, 'e'); v.str(b, 'p', { max: 200 }); v.str(b, 'fp', { max: 200 }); v.str(b, 'rfp', { max: 200 }); v.url(b, 'url'); v.mark(b, 'mark'); v.trip(b, 'trip'); v.int(b, 'tb', { max: 600 }); v.int(b, 'ta', { max: 600 }); v.trvRange(b);
  v.oneOf(b, 'cat', CATS); v.oneOf(b, 'st', STS); v.bool(b, 'fixed'); v.bool(b, 'gp'); v.bool(b, 'allDay'); v.str(b, 'notes', { max: 5000 });
  if (!v.errors.s && !v.errors.e && typeof b.s === 'string' && typeof b.e === 'string' && b.s >= b.e) v.err('e', '終了時刻は開始時刻より後にしてください');
  v.throwIf();
  return { cancelled: false, override: b };
}

router.put('/series/:id/exceptions/:date', wrap(async (req, res) => {
  const b = requireObject(req.body);
  const v = new V(); v.date(req.params, 'date'); v.throwIf();
  const { cur, ver } = await lockSeries(req);
  const x = validateException(b);
  const date = dateOnly(req.params.date);
  const r = await versionedSeriesTx(cur, ver, req.userId, async (tx) => {
    await tx.seriesException.upsert({
      where: { seriesId_date: { seriesId: cur.id, date } },
      create: { ownerId: req.userId, seriesId: cur.id, date, ...x },
      update: x,
    });
    return tx.series.findUnique({ where: { id: cur.id }, include: SINC });
  });
  res.json(seriesOut(r));
}));

router.post('/series/:id/split', wrap(async (req, res) => {
  const b = requireObject(req.body);
  const v = new V(); v.date(b, 'date', { required: true });
  if ('patch' in b && (typeof b.patch !== 'object' || b.patch === null || Array.isArray(b.patch))) v.err('patch', 'オブジェクトで指定してください');
  v.throwIf();
  const { cur, ver } = await lockSeries(req);
  const curOut = seriesOut(cur);
  const date = b.date;
  const v2 = new V();
  if (date <= curOut.from) v2.err('date', '分割日は系列の開始日より後にしてください');
  if (curOut.until && date > curOut.until) v2.err('date', '分割日は系列の終了日以前にしてください');
  v2.throwIf();
  const patch = { ...(b.patch || {}) };
  delete patch.from;
  const base = { ...curOut }; delete base.id; delete base.rrule; delete base.ex; delete base.version; delete base.updatedAt;
  const m = validateSeries({ ...base, ...patch, from: date }, null);
  const oldUntil = addDays(date, -1);
  const result = await versionedSeriesTx(cur, ver, req.userId, async (tx) => {
    await tx.series.update({ where: { id: cur.id }, data: { untilDate: dateOnly(oldUntil), rrule: makeRrule(cur.days, oldUntil) } });
    const nu = await tx.series.create({ data: { ownerId: req.userId, ...seriesData(m) } });
    // date 以降の取消例外は新系列へ移す（date 以降は元系列の範囲外になるため）
    await tx.seriesException.updateMany({ where: { seriesId: cur.id, date: { gte: dateOnly(date) }, cancelled: true }, data: { seriesId: nu.id } });
    await tx.seriesException.deleteMany({ where: { seriesId: cur.id, date: { gte: dateOnly(date) } } });
    const [o, n] = await Promise.all([
      tx.series.findUnique({ where: { id: cur.id }, include: SINC }),
      tx.series.findUnique({ where: { id: nu.id }, include: SINC }),
    ]);
    return { old: seriesOut(o), new: seriesOut(n) };
  });
  res.json(result);
}));

router.delete('/series/:id', wrap((req, res) => softDelete('series', req, res)));

// ---------- places ----------
function validatePlace(b, cur) {
  const v = new V(); const req = !cur;
  v.str(b, 'name', { max: 100, required: req }); v.oneOf(b, 'kind', KINDS, { required: req });
  v.str(b, 'address', { max: 300 }); v.bool(b, 'isHome'); v.throwIf();
  return { ...cur, ...b };
}
const placeData = (m) => ({ name: m.name, kind: m.kind, address: m.address ?? '', isHome: !!m.isHome });

// ---------- routes ----------
function validateRoute(b, cur) {
  const v = new V(); const req = !cur;
  v.str(b, 'a', { max: 100, required: req }); v.str(b, 'b', { max: 100, required: req });
  v.oneOf(b, 'mode', MODES, { required: req });
  v.int(b, 'min', { min: 0, max: 1440, required: req }); v.int(b, 'tr', { max: 20 }); v.int(b, 'walk', { max: 100000 });
  v.int(b, 'fare', { max: 1000000, nullable: true }); v.int(b, 'freq', { min: 1, max: 1440, nullable: true });
  v.str(b, 'note', { max: 1000 }); v.throwIf();
  return { ...cur, ...b };
}
const routeData = (m) => ({ a: m.a, b: m.b, mode: m.mode, min: m.min, tr: m.tr ?? 0, walk: m.walk ?? 0, fare: m.fare ?? null, freq: m.freq ?? null, note: m.note ?? '' });

for (const [path, model, validate, toData, out] of [
  ['places', 'place', validatePlace, placeData, placeOut],
  ['routes', 'route', validateRoute, routeData, routeOut],
]) {
  router.post(`/${path}`, wrap(async (req, res) => {
    const m = validate(requireObject(req.body), null);
    await idempotent(req, res, async () => {
      const r = await prisma.$transaction(async (tx) => {
        await bump(tx, req.userId);
        return tx[model].create({ data: { ownerId: req.userId, ...toData(m) } });
      });
      return { status: 201, body: out(r) };
    });
  }));
  router.patch(`/${path}/:id`, wrap(async (req, res) => {
    const b = requireObject(req.body);
    const ver = parseIfMatch(req);
    const cur = await findOwned(model, req.params.id, req.userId);
    if (cur.version !== ver) throw conflict(out(cur));
    const m = validate(b, out(cur));
    const r = await prisma.$transaction(async (tx) => {
      const u = await tx[model].updateMany({ where: { id: cur.id, version: ver }, data: { ...toData(m), version: { increment: 1 } } });
      if (u.count !== 1) return null;
      await bump(tx, req.userId);
      return tx[model].findUnique({ where: { id: cur.id } });
    });
    if (!r) throw conflict(out(await prisma[model].findUnique({ where: { id: cur.id } })));
    res.json(out(r));
  }));
  router.delete(`/${path}/:id`, wrap((req, res) => softDelete(model, req, res)));
}

// ---------- settings ----------
router.put('/settings', wrap(async (req, res) => {
  const b = requireObject(req.body);
  const v = new V();
  for (const k of Object.keys(b)) if (!['depPrep', 'arrPrep', 'buffer', 'sort'].includes(k)) v.err(k, 'この項目は指定できません');
  v.int(b, 'depPrep', { max: 240, required: true }); v.int(b, 'arrPrep', { max: 240, required: true });
  v.int(b, 'buffer', { max: 240, required: true }); v.oneOf(b, 'sort', SORTS, { required: true });
  v.throwIf();
  const s = { depPrep: b.depPrep, arrPrep: b.arrPrep, buffer: b.buffer, sort: b.sort };
  // 通知・予算・TODO など他の機能が User.settings に持つ値を消さないよう、既存の値にマージする
  const cur = await prisma.user.findUnique({ where: { id: req.userId }, select: { settings: true } });
  const merged = Object.assign({}, (cur && cur.settings && typeof cur.settings === 'object') ? cur.settings : {}, s);
  await prisma.user.update({ where: { id: req.userId }, data: { settings: merged, changeSeq: { increment: 1 } } });
  res.json(s);
}));

// 印の一覧（名前・記号・アイコン・色・非表示、独自の印の追加）。User.settings.marks に保存する
router.put('/settings/marks', wrap(async (req, res) => {
  const b = requireObject(req.body);
  const list = b.marks;
  const bad = (m) => { throw new HttpError(422, 'validation', m); };
  if (!Array.isArray(list) || list.length > 40) bad('印は40個までです');
  const seen = new Set();
  const marks = list.map((x) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) bad('印の形式が正しくありません');
    const k = x.k, sym = typeof x.sym === 'string' ? x.sym.trim() : '', label = typeof x.label === 'string' ? x.label.trim() : '';
    if (typeof k !== 'string' || !MARK_RE.test(k) || seen.has(k)) bad('印のキーが正しくありません');
    seen.add(k);
    if (!sym || [...sym].length > 2) bad('記号は1〜2文字にしてください');
    if (!label || label.length > 20) bad('印の名前は1〜20文字にしてください');
    if (typeof x.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(x.color)) bad('色の指定が正しくありません');
    // ic：アイコンのキー（public/mk-icons.js）。'' は記号の文字を使う。未指定は保存しない（最初からある印は画面側で既定のアイコン）
    if (x.ic !== undefined && (typeof x.ic !== 'string' || (x.ic && !/^[a-z0-9-]{1,32}$/.test(x.ic)))) bad('アイコンの指定が正しくありません');
    const o = { k, sym, label, color: x.color.toLowerCase(), hidden: !!x.hidden };
    if (typeof x.ic === 'string') o.ic = x.ic;
    return o;
  });
  const cur = await prisma.user.findUnique({ where: { id: req.userId }, select: { settings: true } });
  const merged = Object.assign({}, (cur && cur.settings && typeof cur.settings === 'object') ? cur.settings : {}, { marks });
  await prisma.user.update({ where: { id: req.userId }, data: { settings: merged, changeSeq: { increment: 1 } } });
  res.json({ marks });
}));

export default router;
