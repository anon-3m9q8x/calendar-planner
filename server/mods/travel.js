// travel: Google Routes / Places (New) による経路・場所検索（Phase 2）
// §7: Google 由来の経路・時刻・運賃は保存しない・キャッシュしない・ログに出さない。
import { wrap } from '../util.js';

const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const AUTO_URL = 'https://places.googleapis.com/v1/places:autocomplete';
const ROUTES_MASK = [
  'routes.duration', 'routes.distanceMeters', 'routes.legs.steps.travelMode', 'routes.legs.steps.staticDuration',
  'routes.legs.steps.distanceMeters', 'routes.legs.steps.transitDetails', 'routes.travelAdvisory.transitFare',
  'routes.legs.localizedValues',
].join(',');
const AUTO_MASK = 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text';
const MODES = ['TRANSIT', 'WALK', 'DRIVE', 'BICYCLE'];
const DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

let fetchImpl = globalThis.fetch;
export const __setFetch = (f) => { fetchImpl = f; };

const uidOf = (req) => req.user?.id || req.userId;
const key = () => process.env.GOOGLE_MAPS_API_KEY || '';
const unit = (sku) => Number(sku === 'routes' ? (process.env.ROUTES_YEN_PER_REQ || 1.5) : (process.env.PLACES_YEN_PER_REQ || 5));
const month = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
const toDate = (s) => new Date(`${s}:00+09:00`);
const hm = (dt) => new Date(dt.getTime() + 9 * 3600e3).toISOString().slice(11, 16);
const secs = (s) => (typeof s === 'string' ? parseInt(s, 10) || 0 : 0);

// ---- レート制限（メモリ、1ユーザー 30回/分）----
const hits = new Map();
function rateOk(uid) {
  const now = Date.now(), arr = (hits.get(uid) || []).filter(t => now - t < 60e3);
  if (arr.length >= 30) { hits.set(uid, arr); return false; }
  arr.push(now); hits.set(uid, arr); return true;
}

// ---- 外部呼出（タイムアウト 10秒、429/5xx は1回だけ再試行）----
async function callGoogle(url, body, mask) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10e3);
    let r;
    try {
      r = await fetchImpl(url, {
        method: 'POST', signal: ctl.signal, body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': mask },
      });
    } catch (e) {
      clearTimeout(t);
      if (attempt === 0) continue;
      return { ok: false, status: 504 };
    }
    clearTimeout(t);
    if ((r.status === 429 || r.status >= 500) && attempt === 0) continue;
    if (!r.ok) return { ok: false, status: r.status };
    return { ok: true, json: await r.json() };
  }
  return { ok: false, status: 502 };
}

// ---- モック（TRAVEL_MOCK=1）: Routes API / Places API (New) の応答形に沿った JSON ----
function mockFetch(url, opt) {
  const body = JSON.parse(opt.body), res = (j) => Promise.resolve({ ok: true, status: 200, json: async () => j });
  if (url === AUTO_URL) return res({ suggestions: [
    { placePrediction: { placeId: 'ChIJmock1', text: { text: `${body.input}駅 東京都` } } },
    { placePrediction: { placeId: 'ChIJmock2', text: { text: `${body.input}（バス停）` } } },
  ] });
  const iso = (d) => d.toISOString().replace('.000', '');
  if (body.travelMode !== 'TRANSIT') {
    const dur = body.travelMode === 'WALK' ? 2400 : body.travelMode === 'BICYCLE' ? 1200 : 900;
    return res({ routes: [{ duration: `${dur}s`, distanceMeters: dur * 3, legs: [{ steps: [{ travelMode: body.travelMode, staticDuration: `${dur}s`, distanceMeters: dur * 3 }] }] }] });
  }
  const anchorArr = body.arrivalTime ? new Date(body.arrivalTime) : null, anchorDep = body.departureTime ? new Date(body.departureTime) : new Date();
  const routes = [0, 1, 2, 3].map(i => {
    // 各候補 35分: 徒歩5分 → 電車 18分 → 乗換待ち4分 → 地下鉄6分 → 徒歩2分
    const end = anchorArr ? new Date(anchorArr.getTime() - (3 + i * 7) * 60e3) : new Date(anchorDep.getTime() + (40 + i * 7) * 60e3);
    const t0 = new Date(end.getTime() - 35 * 60e3), at = (m) => new Date(t0.getTime() + m * 60e3);
    const td = (from, to, dep, arr, line, short, vtype, vname, head, stops) => ({
      stopDetails: { departureStop: { name: from }, arrivalStop: { name: to }, departureTime: iso(dep), arrivalTime: iso(arr) },
      localizedValues: { departureTime: { time: { text: hm(dep) }, timeZone: 'Asia/Tokyo' }, arrivalTime: { time: { text: hm(arr) }, timeZone: 'Asia/Tokyo' } },
      headsign: head, stopCount: stops,
      transitLine: { name: line, nameShort: short, agencies: [{ name: 'MOCK' }], vehicle: { name: { text: vname }, type: vtype } },
    });
    return {
      duration: '2100s', distanceMeters: 9800 + i * 100,
      legs: [{ localizedValues: { distance: { text: '9.8 km' }, duration: { text: '35分' } }, steps: [
        { travelMode: 'WALK', staticDuration: '180s', distanceMeters: 220 },
        { travelMode: 'WALK', staticDuration: '120s', distanceMeters: 130 },
        { travelMode: 'TRANSIT', staticDuration: '1080s', distanceMeters: 8200, transitDetails: td('新宿', '東京', at(5), at(23), 'JR中央線快速', '中央線', 'HEAVY_RAIL', '電車', '東京', 7) },
        { travelMode: 'TRANSIT', staticDuration: '360s', distanceMeters: 1300, transitDetails: td('東京', '大手町', at(27), at(33), '東京メトロ丸ノ内線', 'M', 'SUBWAY', '地下鉄', '池袋', 1) },
        { travelMode: 'WALK', staticDuration: '120s', distanceMeters: 150 },
      ] }],
      travelAdvisory: i === 1 ? {} : { transitFare: { currencyCode: 'JPY', units: String(380 + i * 10) } },
    };
  });
  return res({ routes });
}

// ---- 変換 ----
const VEH = { SUBWAY: '地下鉄', METRO_RAIL: '地下鉄', BUS: 'バス', INTERCITY_BUS: 'バス', TROLLEYBUS: 'バス', HIGH_SPEED_TRAIN: '新幹線', TRAM: '路面電車', MONORAIL: 'モノレール', FERRY: 'フェリー', CABLE_CAR: 'ケーブルカー', GONDOLA_LIFT: 'ロープウェイ', FUNICULAR: 'ケーブルカー', SHARE_TAXI: '乗合タクシー' };
const MODE_JA = { WALK: '徒歩', DRIVE: '車', BICYCLE: '自転車', TWO_WHEELER: 'バイク' };

function convert(route, mode, from, to, depGuess) {
  const steps = (route.legs || []).flatMap(l => l.steps || []);
  const total = secs(route.duration), legs = [];
  let tr = 0, walk = 0;
  if (mode !== 'TRANSIT') {
    const dep = depGuess, arr = new Date(dep.getTime() + total * 1000);
    if (mode === 'WALK') walk = route.distanceMeters || 0;
    legs.push({ k: 'walk', mode: MODE_JA[mode], from, to, dep: hm(dep), arr: hm(arr), m: route.distanceMeters || 0 });
    return { mode: MODE_JA[mode], depT: dep, arrT: arr, tr: 0, walk, legs };
  }
  // 公共交通: 乗車区間の時刻を基準に、徒歩区間を前後に割り付ける
  const firstRide = steps.findIndex(s => s.transitDetails);
  let cur = firstRide >= 0 ? new Date(steps[firstRide].transitDetails.stopDetails.departureTime) : depGuess;
  const pre = steps.slice(0, Math.max(0, firstRide)).reduce((a, s) => a + secs(s.staticDuration), 0);
  cur = new Date(cur.getTime() - pre * 1000);
  const depT = cur;
  let place = from, wk = null;
  const flush = () => { if (wk) { legs.push(wk); wk = null; } };
  steps.forEach((s, i) => {
    const d = s.transitDetails;
    if (!d) {
      const end = new Date(cur.getTime() + secs(s.staticDuration) * 1000);
      walk += s.distanceMeters || 0;
      if (!wk) wk = { k: 'walk', mode: '徒歩', from: place, to: null, dep: hm(cur), arr: null, m: 0 };
      wk.m += s.distanceMeters || 0; wk.arr = hm(end); cur = end;
      const nx = steps.slice(i + 1).find(x => x.transitDetails);
      wk.to = nx ? nx.transitDetails.stopDetails.departureStop?.name || '' : to;
      return;
    }
    flush();
    const sd = d.stopDetails || {}, line = d.transitLine || {}, dep = new Date(sd.departureTime), arr = new Date(sd.arrivalTime);
    tr++;
    legs.push({
      k: 'ride', mode: VEH[line.vehicle?.type] || '電車', line: line.name || line.nameShort || null,
      kind: line.vehicle?.name?.text || null, dest: d.headsign || null,
      from: sd.departureStop?.name || '', to: sd.arrivalStop?.name || '', dep: hm(dep), arr: hm(arr),
      stops: d.stopCount ?? null, pf: null, pt: null, car: null,
    });
    place = sd.arrivalStop?.name || place; cur = arr;
  });
  flush();
  return { mode: '電車', depT, arrT: cur, tr: Math.max(0, tr - 1), walk, legs };
}

const fareOf = (r) => {
  const f = r.travelAdvisory?.transitFare;
  if (!f || f.units == null) return null;
  return { amount: Number(f.units) + (f.nanos || 0) / 1e9, currency: f.currencyCode || 'JPY' };
};

export async function register(ctx) {
  const { priv, prisma, HttpError } = ctx;
  if (process.env.TRAVEL_MOCK === '1') fetchImpl = mockFetch;

  async function budgetOf(uid) {
    const u = await prisma.user.findUnique({ where: { id: uid }, select: { settings: true } });
    const monthlyYen = Number(u?.settings?.budget?.monthlyYen) > 0 ? Number(u.settings.budget.monthlyYen) : 3000;
    const rows = await prisma.usageCounter.findMany({ where: { ownerId: uid, month: month() } });
    const bySku = {};
    rows.forEach(r => { bySku[r.sku] = { count: r.count, estYen: Math.round(r.count * unit(r.sku) * 10) / 10 }; });
    const usedYen = Math.round(Object.values(bySku).reduce((a, x) => a + x.estYen, 0) * 10) / 10;
    return { monthlyYen, usedYen, bySku, pct: Math.round((usedYen / monthlyYen) * 1000) / 10, configured: !!key(), month: month() };
  }
  async function count(uid, sku) {
    const mo = month(), row = await prisma.usageCounter.upsert({
      where: { ownerId_month_sku: { ownerId: uid, month: mo, sku } },
      create: { ownerId: uid, month: mo, sku, count: 1, estYen: Math.round(unit(sku)) },
      update: { count: { increment: 1 } },
    });
    await prisma.usageCounter.update({ where: { id: row.id }, data: { estYen: Math.round(row.count * unit(sku)) } });
  }
  async function guard(uid) {
    if (!key()) throw new HttpError(503, 'not_configured', 'Google の API キーが未設定です');
    if (!rateOk(uid)) throw new HttpError(429, 'rate_limited', '検索が多すぎます。1分ほど待ってください');
    const b = await budgetOf(uid);
    if (b.usedYen >= b.monthlyYen) throw new HttpError(429, 'budget_exceeded', '今月の検索予算に達したため停止中です');
  }
  async function routes(uid, body) {
    const r = await callGoogle(ROUTES_URL, body, ROUTES_MASK);
    await count(uid, 'routes');
    if (!r.ok) throw new HttpError(r.status >= 500 || r.status === 429 ? 502 : 400, 'upstream', '経路検索に失敗しました');
    return r.json.routes || [];
  }
  async function resolve(uid, s) {
    const p = await prisma.place.findFirst({ where: { ownerId: uid, name: s, deletedAt: null }, select: { address: true } });
    return p?.address || s;
  }

  priv.get('/budget', wrap(async (req, res) => res.json(await budgetOf(uidOf(req)))));
  priv.put('/budget', wrap(async (req, res) => {
    const v = Number(req.body?.monthlyYen);
    if (!Number.isInteger(v) || v < 0 || v > 1e6) throw new HttpError(400, 'validation', '月額上限は 0〜1,000,000 の整数で入力してください', { monthlyYen: '0〜1000000 の整数' });
    const u = await prisma.user.findUnique({ where: { id: uidOf(req) }, select: { settings: true } });
    const s = { ...(u?.settings || {}), budget: { ...(u?.settings?.budget || {}), monthlyYen: v } };
    await prisma.user.update({ where: { id: uidOf(req) }, data: { settings: s, changeSeq: { increment: 1 } } });
    res.json(await budgetOf(uidOf(req)));
  }));

  priv.get('/places/autocomplete', wrap(async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (!q) return res.json([]);
    await guard(uidOf(req));
    const r = await callGoogle(AUTO_URL, { input: q, languageCode: 'ja', regionCode: 'jp' }, AUTO_MASK);
    await count(uidOf(req), 'places');
    if (!r.ok) throw new HttpError(502, 'upstream', '場所検索に失敗しました');
    res.json((r.json.suggestions || []).filter(s => s.placePrediction).map(s => ({ placeId: s.placePrediction.placeId, text: s.placePrediction.text?.text || '' })));
  }));

  priv.post('/travel/search', wrap(async (req, res) => {
    const b = req.body || {}, uid = uidOf(req), fe = {};
    const from = typeof b.from === 'string' ? b.from.trim().slice(0, 200) : '', to = typeof b.to === 'string' ? b.to.trim().slice(0, 200) : '';
    if (!from) fe.from = '必須'; if (!to) fe.to = '必須';
    if (!!b.arriveBy === !!b.departAt) fe.arriveBy = 'arriveBy か departAt のどちらか一方';
    const t = b.arriveBy || b.departAt;
    if (t && (!DT_RE.test(t) || Number.isNaN(toDate(t).getTime()))) fe[b.arriveBy ? 'arriveBy' : 'departAt'] = 'YYYY-MM-DDTHH:MM';
    const modes = Array.isArray(b.modes) && b.modes.length ? b.modes : ['TRANSIT'];
    if (!modes.every(m => MODES.includes(m))) fe.modes = MODES.join('/');
    if (Object.keys(fe).length) throw new HttpError(400, 'validation', '入力を確認してください', fe);
    await guard(uid);
    const origin = { address: await resolve(uid, from) }, destination = { address: await resolve(uid, to) };
    const base = { origin, destination, computeAlternativeRoutes: true, languageCode: 'ja', regionCode: 'JP' };
    const when = toDate(t), now = new Date(), out = [];
    for (const mode of [...new Set(modes)]) {
      const q = { ...base, travelMode: mode };
      if (mode === 'DRIVE') q.routingPreference = 'TRAFFIC_AWARE';
      if (mode === 'TRANSIT') {
        if (b.arriveBy) q.arrivalTime = when.toISOString(); else q.departureTime = when.toISOString();
        (await routes(uid, q)).forEach(r => out.push({ r, c: convert(r, mode, from, to, when) }));
        continue;
      }
      // 到着指定非対応: 出発時刻を逆算して反復検証（最大2回）
      let dep = b.arriveBy ? new Date(when.getTime() - 30 * 60e3) : when, got = [];
      for (let i = 0; i < (b.arriveBy ? 2 : 1); i++) {
        const qq = { ...q }; if (dep > now) qq.departureTime = dep.toISOString(); else delete qq.routingPreference;
        got = await routes(uid, qq);
        if (!b.arriveBy || !got[0]) break;
        const nd = new Date(when.getTime() - secs(got[0].duration) * 1000);
        if (Math.abs(nd - dep) < 60e3) break;
        dep = nd;
      }
      if (b.arriveBy && got[0]) dep = new Date(when.getTime() - secs(got[0].duration) * 1000);
      got.forEach(r => out.push({ r, c: convert(r, mode, from, to, dep) }));
    }
    const fetchedAt = new Date().toISOString();
    const cands = out.map(({ r, c }) => ({
      mode: c.mode, dep: hm(c.depT), arr: hm(c.arrT), min: Math.round((c.arrT - c.depT) / 60e3), tr: c.tr, walk: c.walk,
      distance: r.distanceMeters || 0, fare: fareOf(r), legs: c.legs, source: 'Google', fetchedAt,
      _a: c.arrT.getTime(), _d: c.depT.getTime(),
    }));
    // 到着指定は遅い到着（期限に近い）順、出発指定は早い出発順で最大3件
    cands.sort((x, y) => b.arriveBy ? (y._a - x._a) || (x.tr - y.tr) : (x._d - y._d) || (x._a - y._a));
    res.json({ candidates: cands.slice(0, 3).map(({ _a, _d, ...c }) => c), fetchedAt, source: 'Google' });
  }));
}
