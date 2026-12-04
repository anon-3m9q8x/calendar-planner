// 通知（§12）: Web Push + アプリ内通知 + スケジューラ
import crypto from 'node:crypto';
import * as wpNs from 'web-push';
const webpush = wpNs.default || wpNs;
import { toUtc, dateOnly, fmtDate, fmtHm, addDays, V, requireObject, wrap, isHm } from '../util.js';

const DEF = { enabled: true, startBefore: 10, departBefore: 10, boardBefore: 3, morning: '07:00', evening: '21:00', quietFrom: '23:00', quietTo: '06:30', hideDetails: false };
const DEF_S = { depPrep: 5, arrPrep: 5, buffer: 10 };
const HORIZON_H = 36;
const VAPID = { pub: process.env.VAPID_PUBLIC_KEY || '', priv: process.env.VAPID_PRIVATE_KEY || '', subj: process.env.VAPID_SUBJECT || '' };
let pushReady = false;
if (VAPID.pub && VAPID.priv && VAPID.subj) {
  try { webpush.setVapidDetails(VAPID.subj, VAPID.pub, VAPID.priv); pushReady = true; } catch (e) { console.error('[notify] VAPID 設定が不正です'); }
}

const hm2m = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
const m2hm = (n) => { n = ((n % 1440) + 1440) % 1440; return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'); };
const at = (d, min) => new Date(toUtc(d, '00:00').getTime() + min * 60000);
const jstMin = (dt) => hm2m(fmtHm(dt));
const jstDate = (dt) => fmtDate(new Date(dt.getTime() + 9 * 3600e3));
const h8 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
const prefsOf = (u) => Object.assign({}, DEF, (u.settings && u.settings.notify) || {});
const live = (o) => o.st !== 'cancelled' && o.st !== 'postponed';

function inQuiet(p, dt) {
  const f = hm2m(p.quietFrom), t = hm2m(p.quietTo), m = jstMin(dt);
  if (f === t) return false;
  return f < t ? m >= f && m < t : m >= f || m < t;
}
function quietEnd(p, dt) { // dt を含む静音時間の終わり
  const d = jstDate(dt), t = hm2m(p.quietTo);
  let e = at(d, t); if (e <= dt) e = at(addDays(d, 1), t); return e;
}

// ---- 予定の展開（Asia/Tokyo） ----
export async function occurrences(prisma, ownerId, days) {
  const [events, series] = await Promise.all([
    prisma.event.findMany({ where: { ownerId, deletedAt: null, date: { gte: dateOnly(days[0]), lte: dateOnly(days[days.length - 1]) } } }),
    prisma.series.findMany({ where: { ownerId, deletedAt: null }, include: { exceptions: true } }),
  ]);
  const byDay = {};
  for (const d of days) byDay[d] = [];
  for (const e of events) {
    const d = fmtDate(e.date); if (!byDay[d]) continue;
    byDay[d].push({ id: e.id, d, t: e.title, p: e.place, fp: e.fromPlace || '', s: e.allDay ? null : fmtHm(e.startAt), e: e.allDay ? null : fmtHm(e.endAt), allDay: e.allDay, st: e.status, ver: 'e' + e.version });
  }
  for (const sr of series) {
    const from = fmtDate(sr.fromDate), until = fmtDate(sr.untilDate);
    for (const d of days) {
      if (d < from || (until && d > until) || !sr.days.includes(dateOnly(d).getUTCDay())) continue;
      const x = sr.exceptions.find((y) => fmtDate(y.date) === d);
      if (x && x.cancelled) continue;
      const o = Object.assign({ t: sr.title, p: sr.place, fp: sr.fromPlace || '', s: sr.allDay ? null : sr.startTime, e: sr.allDay ? null : sr.endTime, allDay: sr.allDay, st: sr.status }, (x && x.override) || {});
      byDay[d].push({ id: sr.id + '@' + d, d, t: o.t, p: o.p || '', fp: o.fp || '', s: o.allDay ? null : o.s, e: o.allDay ? null : o.e, allDay: !!o.allDay, st: o.st, ver: 's' + sr.version + (x ? '.' + x.updatedAt.getTime() : '') });
    }
  }
  for (const d of days) byDay[d] = byDay[d].filter((o) => live(o) && o.t != null).sort((a, b) => (a.allDay ? -1 : hm2m(a.s)) - (b.allDay ? -1 : hm2m(b.s)));
  return byDay;
}

function segments(list, routes, s) {
  const es = list.filter((o) => !o.allDay && o.p && isHm(o.s) && isHm(o.e)), out = [];
  for (let i = 0; i < es.length; i++) {
    // 出発場所（fp）があればそこから、なければ直前の予定の場所から移動する
    const P = es[i - 1], B = es[i], from = B.fp || (P && P.p);
    if (!from || from === B.p) continue;
    const rs = routes.filter((r) => (r.a === from && r.b === B.p) || (r.a === B.p && r.b === from));
    if (!rs.length) continue;
    const r = rs.slice().sort((x, y) => x.min - y.min)[0];
    const deadline = hm2m(B.s) - s.arrPrep - s.buffer, dep = deadline - r.min;
    const ready = P ? hm2m(P.e) + s.depPrep : dep, A = Object.assign({}, P || { ver: '0' }, { p: from });
    out.push({ A, B, r, ready, deadline, dep, short: dep < ready ? ready - dep : 0 });
  }
  return out;
}

// オーナー1人分の通知候補（dedupeKey -> 候補）
async function compute(prisma, user, now) {
  const p = prefsOf(user); const s = Object.assign({}, DEF_S, user.settings || {});
  const cand = new Map(); if (!p.enabled) return { cand, p };
  const today = jstDate(now), days = [addDays(today, -1), today, addDays(today, 1), addDays(today, 2)];
  const [byDay, routes] = await Promise.all([occurrences(prisma, user.id, days), prisma.route.findMany({ where: { ownerId: user.id, deletedAt: null } })]);
  const end = new Date(now.getTime() + HORIZON_H * 3600e3), grace = new Date(now.getTime() - 5 * 60000);
  const add = (kind, refId, target, ver, schedule, title, body) => {
    let sch = schedule; if (inQuiet(p, sch)) sch = quietEnd(p, sch);
    if (sch > end) return;
    if (sch < grace && !(target > now)) return; // 過ぎたものは対象外（対象時刻前なら遅れて送る）
    const key = `${kind}:${refId}:${target.toISOString()}:${ver}`;
    cand.set(key, { dedupeKey: key, kind, refId, scheduleAt: sch, title: p.hideDetails ? '予定の通知' : title, body: p.hideDetails ? 'アプリで内容を確認してください' : body });
  };
  for (const d of days) {
    const list = byDay[d] || [];
    for (const o of list) {
      if (o.allDay || !isHm(o.s)) continue;
      const t = toUtc(d, o.s);
      add('start', o.id, t, o.ver, new Date(t.getTime() - p.startBefore * 60000), `${o.s} ${o.t}`, `${p.startBefore}分後に開始${o.p ? '・' + o.p : ''}`);
    }
    const segs = segments(list, routes, s);
    for (const g of segs) {
      const t = at(d, g.dep), ver = `${g.A.ver}.${g.B.ver}.r${g.r.version}.${s.depPrep}.${s.arrPrep}.${s.buffer}`;
      add('depart', g.B.id, t, ver, new Date(t.getTime() - p.departBefore * 60000), `${m2hm(g.dep)} に出発: ${g.B.t}`,
        `${g.A.p} → ${g.B.p}（${g.r.mode} ${g.r.min}分・手入力の移動枠）。${g.B.s} 開始。運行状況は未確認です。`);
    }
    const timed = list.filter((o) => !o.allDay);
    const sum = list.length ? `${list.length}件の予定。最初は ${timed[0] ? timed[0].s + ' ' : '終日 '}${(timed[0] || list[0]).t}` : '予定はありません';
    add('morning', d, at(d, hm2m(p.morning)), h8(sum), at(d, hm2m(p.morning)), `今日の予定（${d.slice(5).replace('-', '/')}）`, sum);
    const short = segs.filter((g) => g.short > 0);
    if (short.length) {
      const b = short.map((g) => `${g.A.p}→${g.B.p} ${g.short}分不足`).join('、');
      add('short', d, at(d, hm2m(p.morning)), h8(b), at(d, hm2m(p.morning)), '移動が間に合わない区間があります', b);
    }
    const nd = addDays(d, 1), nl = byDay[nd];
    if (nl) {
      const nt = nl.filter((o) => !o.allDay);
      const sum2 = nl.length ? `${nl.length}件の予定。最初は ${nt[0] ? nt[0].s + ' ' : '終日 '}${(nt[0] || nl[0]).t}` : '予定はありません';
      add('evening', nd, at(d, hm2m(p.evening)), h8(sum2), at(d, hm2m(p.evening)), `明日の予定（${nd.slice(5).replace('-', '/')}）`, sum2);
    }
  }
  return { cand, p };
}

async function deliver(prisma, n, ownerId) {
  const subs = pushReady ? await prisma.pushSubscription.findMany({ where: { ownerId } }) : [];
  if (!subs.length) { await prisma.notification.update({ where: { id: n.id }, data: { state: 'inapp', sentAt: new Date() } }); return 'inapp'; }
  const payload = JSON.stringify({ title: n.title, body: n.body, tag: n.dedupeKey, url: '/', id: n.id });
  let ok = 0;
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 }); ok++; } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await prisma.pushSubscription.deleteMany({ where: { id: s.id } });
      else console.error('[notify] push 送信失敗', e.statusCode || e.code || 'error');
    }
  }
  const state = ok ? 'sent' : 'inapp';
  await prisma.notification.update({ where: { id: n.id }, data: { state, sentAt: new Date() } });
  return state;
}

export async function tickOwner(prisma, user, now = new Date()) {
  const { cand, p } = await compute(prisma, user, now);
  const existing = await prisma.notification.findMany({ where: { ownerId: user.id, dedupeKey: { in: [...cand.keys()] } }, select: { dedupeKey: true, state: true } });
  const ex = new Map(existing.map((x) => [x.dedupeKey, x.state]));
  for (const c of cand.values()) {
    if (!ex.has(c.dedupeKey)) await prisma.notification.create({ data: Object.assign({ ownerId: user.id }, c) }).catch(() => {});
    else if (ex.get(c.dedupeKey) === 'pending') await prisma.notification.updateMany({ where: { ownerId: user.id, dedupeKey: c.dedupeKey, state: 'pending' }, data: { title: c.title, body: c.body, scheduleAt: c.scheduleAt } });
  }
  // 計算結果から外れた pending（時刻変更・取消・削除・無効化）は取消
  await prisma.notification.updateMany({ where: { ownerId: user.id, state: 'pending', kind: { not: 'test' }, dedupeKey: { notIn: [...cand.keys()] } }, data: { state: 'cancelled' } });
  if (inQuiet(p, now)) return;
  const due = await prisma.notification.findMany({ where: { ownerId: user.id, state: 'pending', scheduleAt: { lte: now } }, orderBy: { scheduleAt: 'asc' } });
  for (const n of due) {
    if (n.kind !== 'test' && !cand.has(n.dedupeKey)) continue; // 最新版でなければ送らない
    const claim = await prisma.notification.updateMany({ where: { id: n.id, state: 'pending' }, data: { state: 'sending' } }); // 重複送信防止
    if (claim.count !== 1) continue;
    await deliver(prisma, n, user.id).catch(async () => { await prisma.notification.update({ where: { id: n.id }, data: { state: 'inapp', sentAt: new Date() } }); });
  }
}

let running = false;
async function tickAll(prisma) {
  if (running) return; running = true;
  try {
    const users = await prisma.user.findMany({ select: { id: true, settings: true } });
    for (const u of users) await tickOwner(prisma, u).catch((e) => console.error('[notify] tick 失敗', e.message));
  } finally { running = false; }
}

const uid = (req) => req.userId || (req.user && req.user.id);
const out = (n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, scheduleAt: n.scheduleAt.toISOString(), state: n.state, sentAt: n.sentAt && n.sentAt.toISOString(), read: !!n.readAt });

export async function register(ctx) {
  const { priv, prisma, HttpError } = ctx;
  const user = (req) => prisma.user.findUnique({ where: { id: uid(req) } });

  priv.get('/notifications/config', wrap(async (req, res) => {
    const u = await user(req);
    res.json({ vapidPublicKey: pushReady ? VAPID.pub : null, prefs: prefsOf(u) });
  }));

  priv.put('/notifications/prefs', wrap(async (req, res) => {
    const b = requireObject(req.body); const v = new V();
    for (const k of Object.keys(b)) if (!(k in DEF)) v.err(k, 'この項目は指定できません');
    for (const k of ['startBefore', 'departBefore', 'boardBefore']) if (k in b && !(Number.isInteger(b[k]) && b[k] >= 0 && b[k] <= 240)) v.err(k, '0〜240 の整数で入力してください');
    for (const k of ['morning', 'evening', 'quietFrom', 'quietTo']) if (k in b && !isHm(b[k])) v.err(k, 'HH:MM で入力してください');
    for (const k of ['enabled', 'hideDetails']) if (k in b && typeof b[k] !== 'boolean') v.err(k, 'true/false で指定してください');
    v.throwIf();
    const u = await user(req);
    const prefs = Object.assign(prefsOf(u), b);
    await prisma.user.update({ where: { id: u.id }, data: { settings: Object.assign({}, u.settings || {}, { notify: prefs }) } });
    tickOwner(prisma, Object.assign({}, u, { settings: Object.assign({}, u.settings || {}, { notify: prefs }) })).catch(() => {});
    res.json(prefs);
  }));

  priv.post('/push/subscribe', wrap(async (req, res) => {
    if (!pushReady) throw new HttpError(503, 'not_configured', 'Web Push は未設定です（アプリ内通知のみ）');
    const b = requireObject(req.body); const v = new V();
    if (typeof b.endpoint !== 'string' || !/^https:\/\//.test(b.endpoint) || b.endpoint.length > 2000) v.err('endpoint', '購読先が不正です');
    if (!b.keys || typeof b.keys.p256dh !== 'string' || typeof b.keys.auth !== 'string' || b.keys.p256dh.length > 200 || b.keys.auth.length > 100) v.err('keys', '鍵が不正です');
    v.throwIf();
    const ua = String(req.get('user-agent') || '').slice(0, 200);
    const cur = await prisma.pushSubscription.findUnique({ where: { endpoint: b.endpoint } });
    if (cur) await prisma.pushSubscription.update({ where: { id: cur.id }, data: { ownerId: uid(req), p256dh: b.keys.p256dh, auth: b.keys.auth, userAgent: ua } });
    else await prisma.pushSubscription.create({ data: { ownerId: uid(req), endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth, userAgent: ua } });
    res.json({ ok: true });
  }));

  priv.delete('/push/subscribe', wrap(async (req, res) => {
    const b = requireObject(req.body);
    if (typeof b.endpoint !== 'string') throw new HttpError(400, 'validation', '購読先が不正です', { endpoint: '必須です' });
    await prisma.pushSubscription.deleteMany({ where: { ownerId: uid(req), endpoint: b.endpoint } });
    res.json({ ok: true });
  }));

  priv.get('/notifications', wrap(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
    const rows = await prisma.notification.findMany({ where: { ownerId: uid(req), state: { in: ['sent', 'inapp'] } }, orderBy: { sentAt: 'desc' }, take: limit });
    res.json({ items: rows.map(out), unread: rows.filter((r) => !r.readAt).length });
  }));

  priv.post('/notifications/:id/read', wrap(async (req, res) => {
    const r = await prisma.notification.updateMany({ where: { id: req.params.id, ownerId: uid(req), readAt: null }, data: { readAt: new Date() } }).catch(() => ({ count: 0 }));
    res.json({ ok: true, updated: r.count });
  }));

  priv.post('/notifications/test', wrap(async (req, res) => {
    const u = await user(req); const p = prefsOf(u);
    const n = await prisma.notification.create({ data: { ownerId: u.id, dedupeKey: 'test:' + crypto.randomUUID(), kind: 'test', title: p.hideDetails ? '予定の通知' : 'テスト通知', body: '通知はこのように届きます。', scheduleAt: new Date(), state: 'sending' } });
    const state = await deliver(prisma, n, u.id);
    res.json({ id: n.id, state, pushConfigured: pushReady });
  }));

  ctx.start(() => {
    setTimeout(() => tickAll(prisma).catch(() => {}), 2000).unref();
    setInterval(() => tickAll(prisma).catch(() => {}), 60000).unref();
  });
}
