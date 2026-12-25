// 勤務時間。User.settings.work = { months: { "YYYY-MM": {s,e,hol,co?} }, days: { "YYYY-MM-DD": {off:true} | {on:true} | {s,e,co?} } }
// months … 月ごとの基本（hol=true なら土日祝は休み）。days … 日ごとの個別指定（月の基本より優先）
// co … 企業名（50文字まで）。日ごとの指定に co がなければ月の企業名を使う
// 祝日の判定は画面側（index.html の holiday()）で行う。e が s より前なら翌日までの勤務
import { wrap, requireObject, isDate, isHm } from '../util.js';

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

export async function register(ctx) {
  const { priv, prisma, HttpError } = ctx;
  const bad = (m) => { throw new HttpError(422, 'validation', m); };
  const time = (x) => {
    if (!isHm(x.s) || !isHm(x.e)) bad('勤務の開始と終了を HH:MM で指定してください');
    if (x.s === x.e) bad('勤務の開始と終了を別の時刻にしてください');
    const o = { s: x.s, e: x.e };
    if (x.co !== undefined) {
      if (typeof x.co !== 'string' || x.co.trim().length > 50) bad('企業名は50文字以内にしてください');
      o.co = x.co.trim();
    }
    return o;
  };

  // 渡した月・日だけを差し替える。null で削除（月を消すと、その月の個別指定も消す）
  priv.put('/work', wrap(async (req, res) => {
    const b = requireObject(req.body), ms = b.months ?? {}, dy = b.days ?? {};
    if (!isObj(ms) || !isObj(dy)) bad('勤務時間の形式が正しくありません');
    const mk = Object.keys(ms), dk = Object.keys(dy);
    if (mk.length > 36) bad('一度に登録できるのは36か月までです');
    if (dk.length > 100) bad('一度に変更できるのは100日までです');
    const months = {}, days = {};
    for (const k of mk) {
      const x = ms[k];
      if (!YM.test(k)) bad('月は YYYY-MM で指定してください');
      if (x === null) { months[k] = null; continue; }
      if (!isObj(x) || typeof x.hol !== 'boolean') bad('勤務時間の形式が正しくありません');
      months[k] = { ...time(x), hol: x.hol };
    }
    for (const k of dk) {
      const x = dy[k];
      if (!isDate(k)) bad('日付は YYYY-MM-DD で指定してください');
      if (x === null) { days[k] = null; continue; }
      if (!isObj(x)) bad('勤務時間の形式が正しくありません');
      days[k] = x.off === true ? { off: true } : x.on === true ? { on: true } : time(x);
    }
    const u = await prisma.user.findUnique({ where: { id: req.userId }, select: { settings: true } });
    const settings = isObj(u.settings) ? u.settings : {}, cur = isObj(settings.work) ? settings.work : {};
    const work = { months: { ...cur.months }, days: { ...cur.days } };
    for (const k of mk) {
      if (months[k]) work.months[k] = months[k];
      else { delete work.months[k]; for (const d of Object.keys(work.days)) if (d.startsWith(k)) delete work.days[d]; }
    }
    for (const k of dk) { if (days[k]) work.days[k] = days[k]; else delete work.days[k]; }
    if (Object.keys(work.months).length > 240 || Object.keys(work.days).length > 2000) bad('勤務時間の登録数が上限を超えました。古い月を削除してください');
    await prisma.user.update({ where: { id: req.userId }, data: { settings: { ...settings, work }, changeSeq: { increment: 1 } } });
    res.json(work);
  }));
}
