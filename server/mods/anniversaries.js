// 記念日・誕生日（Anniversary）。毎年同じ月日に表示する。2/29 はうるう年以外は 2/28 に出す（表示側）
import { wrap, V, requireObject } from '../util.js';

const KINDS = ['birthday', 'anniv'];
const MDAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export const annivOut = (a) => ({ id: a.id, title: a.title, kind: a.kind, mo: a.month, day: a.day, year: a.year });

export async function register(ctx) {
  const { priv, prisma, HttpError } = ctx;
  const uid = (req) => req.userId || (req.user && req.user.id);
  const bump = (ownerId) => prisma.user.update({ where: { id: ownerId }, data: { changeSeq: { increment: 1 } } });
  const mine = async (req) => {
    const a = await prisma.anniversary.findFirst({ where: { id: String(req.params.id), ownerId: uid(req) } });
    if (!a) throw new HttpError(404, 'not_found', '記念日が見つかりません');
    return a;
  };
  function check(b, cur) {
    const v = new V(), req = !cur;
    v.str(b, 'title', { required: req, max: 100 });
    if ('title' in b && !String(b.title || '').trim()) v.err('title', '名前を入れてください');
    if ('kind' in b && !KINDS.includes(b.kind)) v.err('kind', '種類が不正です');
    v.int(b, 'mo', { min: 1, max: 12, required: req });
    v.int(b, 'day', { min: 1, max: 31, required: req });
    v.int(b, 'year', { min: 1000, max: 9999, nullable: true });
    v.throwIf();
    const mo = 'mo' in b ? b.mo : cur.month, day = 'day' in b ? b.day : cur.day;
    if (day > MDAYS[mo - 1]) throw new HttpError(422, 'validation', `${mo}月に${day}日はありません`);
  }
  const data = (b) => {
    const d = {};
    if ('title' in b) d.title = String(b.title).trim();
    if ('kind' in b) d.kind = b.kind;
    if ('mo' in b) d.month = b.mo;
    if ('day' in b) d.day = b.day;
    if ('year' in b) d.year = b.year == null ? null : b.year;
    return d;
  };

  priv.get('/anniversaries', wrap(async (req, res) => {
    const items = await prisma.anniversary.findMany({ where: { ownerId: uid(req) }, orderBy: [{ month: 'asc' }, { day: 'asc' }, { createdAt: 'asc' }] });
    res.json({ items: items.map(annivOut) });
  }));
  priv.post('/anniversaries', wrap(async (req, res) => {
    const b = requireObject(req.body); check(b, null);
    const ownerId = uid(req);
    if (await prisma.anniversary.count({ where: { ownerId } }) >= 500) throw new HttpError(422, 'validation', '記念日は500件までです');
    const a = await prisma.anniversary.create({ data: { ownerId, kind: 'anniv', ...data(b) } });
    await bump(ownerId);
    res.status(201).json(annivOut(a));
  }));
  priv.patch('/anniversaries/:id', wrap(async (req, res) => {
    const b = requireObject(req.body), cur = await mine(req); check(b, cur);
    const a = await prisma.anniversary.update({ where: { id: cur.id }, data: data(b) });
    await bump(cur.ownerId);
    res.json(annivOut(a));
  }));
  priv.delete('/anniversaries/:id', wrap(async (req, res) => {
    const cur = await mine(req);
    await prisma.anniversary.delete({ where: { id: cur.id } });
    await bump(cur.ownerId);
    res.status(204).end();
  }));
}
