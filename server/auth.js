import express from 'express';
import crypto from 'node:crypto';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { prisma, HttpError, wrap, sha256, seal, unseal } from './util.js';

const SESSION_DAYS = 30;
const CH_TTL = 5 * 60e3;
const isProd = () => process.env.NODE_ENV === 'production';
const rpID = () => process.env.RP_ID || 'localhost';
const origin = () => process.env.APP_ORIGIN || 'http://localhost:3000';

// ---- WebAuthn challenge: 暗号化した短命 Cookie（5分）----
function putChallenge(res, data) {
  res.cookie('wch', seal(data, CH_TTL), { httpOnly: true, sameSite: 'strict', secure: isProd(), maxAge: CH_TTL, path: '/api/v1/auth' });
}
function takeChallenge(req, res, kind) {
  const c = unseal(req.cookies?.wch);
  res.clearCookie('wch', { path: '/api/v1/auth' });
  if (!c || c.kind !== kind) throw new HttpError(400, 'challenge_expired', '認証の有効期限が切れました。もう一度お試しください');
  return c;
}

// ---- セッション ----
export async function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await prisma.session.create({ data: { ownerId: userId, idHash: sha256(token), expiresAt: new Date(Date.now() + SESSION_DAYS * 864e5) } });
  res.cookie('sid', token, { httpOnly: true, sameSite: 'strict', secure: isProd(), maxAge: SESSION_DAYS * 864e5, path: '/' });
}

export const loadSession = wrap(async (req, _res, next) => {
  const t = req.cookies?.sid;
  if (t && typeof t === 'string' && t.length < 100) {
    const s = await prisma.session.findUnique({ where: { idHash: sha256(t) } });
    if (s && s.expiresAt > new Date()) { req.userId = s.ownerId; req.sessionId = s.id; }
  }
  next();
});

export function requireLogin(req, _res, next) {
  if (!req.userId) return next(new HttpError(401, 'unauthorized', 'ログインが必要です'));
  next();
}

const owner = () => prisma.user.findFirst({ orderBy: { createdAt: 'asc' } });

const router = express.Router();

router.get('/state', wrap(async (req, res) => {
  const n = await prisma.credential.count();
  res.json({ registered: n > 0, loggedIn: !!req.userId });
}));

router.post('/register/options', wrap(async (req, res) => {
  const credCount = await prisma.credential.count();
  let user;
  if (req.userId) {
    user = await prisma.user.findUnique({ where: { id: req.userId } });
  } else if (credCount === 0) {
    const tok = req.body?.setupToken;
    const expected = process.env.SETUP_TOKEN;
    const ok = expected && typeof tok === 'string' && tok.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(expected));
    if (!ok) throw new HttpError(403, 'forbidden', 'セットアップトークンが正しくありません');
    user = await owner(); // 既存ユーザー（資格情報なし）があれば再利用
  } else {
    throw new HttpError(403, 'forbidden', '新しいパスキーの登録はログイン中のみ可能です');
  }
  const existing = user ? await prisma.credential.findMany({ where: { ownerId: user.id } }) : [];
  const options = await generateRegistrationOptions({
    rpName: 'カレンダー', rpID: rpID(), userName: 'owner', userDisplayName: 'オーナー',
    userID: user ? new TextEncoder().encode(user.id) : undefined,
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({ id: c.credentialId, transports: c.transports })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
  putChallenge(res, { kind: 'reg', challenge: options.challenge, userId: user?.id || null, addMode: !!req.userId });
  res.json(options);
}));

router.post('/register/verify', wrap(async (req, res) => {
  const c = takeChallenge(req, res, 'reg');
  const response = req.body?.response;
  if (!response || typeof response !== 'object') throw new HttpError(400, 'bad_request', 'response が必要です');
  if (c.addMode && req.userId !== c.userId) throw new HttpError(403, 'forbidden', '権限がありません');
  let v;
  try {
    v = await verifyRegistrationResponse({ response, expectedChallenge: c.challenge, expectedOrigin: origin(), expectedRPID: rpID() });
  } catch { throw new HttpError(400, 'verification_failed', 'パスキーの検証に失敗しました'); }
  if (!v.verified || !v.registrationInfo) throw new HttpError(400, 'verification_failed', 'パスキーの検証に失敗しました');
  const info = v.registrationInfo;
  const userId = await prisma.$transaction(async (tx) => {
    let uid = c.userId;
    if (!c.addMode) {
      // 初回登録: 競合防止のため再確認
      if ((await tx.credential.count()) > 0) throw new HttpError(403, 'forbidden', 'すでに登録済みです');
      if (!uid) uid = (await tx.user.create({ data: {} })).id;
    }
    await tx.credential.create({
      data: {
        ownerId: uid, credentialId: info.credentialID, publicKey: Buffer.from(info.credentialPublicKey),
        counter: BigInt(info.counter), transports: response.response?.transports || [],
      },
    });
    return uid;
  });
  if (!req.userId) await createSession(res, userId);
  res.json({ verified: true });
}));

router.post('/login/options', wrap(async (req, res) => {
  const options = await generateAuthenticationOptions({ rpID: rpID(), userVerification: 'preferred' });
  putChallenge(res, { kind: 'auth', challenge: options.challenge });
  res.json(options);
}));

router.post('/login/verify', wrap(async (req, res) => {
  const c = takeChallenge(req, res, 'auth');
  const response = req.body?.response;
  if (!response || typeof response.id !== 'string') throw new HttpError(400, 'bad_request', 'response が必要です');
  const cred = await prisma.credential.findUnique({ where: { credentialId: response.id } });
  if (!cred) throw new HttpError(401, 'unauthorized', 'パスキーが見つかりません');
  let v;
  try {
    v = await verifyAuthenticationResponse({
      response, expectedChallenge: c.challenge, expectedOrigin: origin(), expectedRPID: rpID(),
      authenticator: { credentialID: cred.credentialId, credentialPublicKey: new Uint8Array(cred.publicKey), counter: Number(cred.counter), transports: cred.transports },
    });
  } catch { throw new HttpError(401, 'unauthorized', 'パスキーの検証に失敗しました'); }
  if (!v.verified) throw new HttpError(401, 'unauthorized', 'パスキーの検証に失敗しました');
  await prisma.credential.update({ where: { id: cred.id }, data: { counter: BigInt(v.authenticationInfo.newCounter) } });
  await createSession(res, cred.ownerId);
  res.json({ verified: true });
}));

// ---- 登録済みパスキーの一覧・削除（ログイン中のみ）----
router.get('/passkeys', wrap(async (req, res) => {
  if (!req.userId) throw new HttpError(401, 'unauthorized', 'ログインが必要です');
  const rows = await prisma.credential.findMany({ where: { ownerId: req.userId }, orderBy: { createdAt: 'asc' } });
  res.json({ items: rows.map((c) => ({ id: c.id, createdAt: c.createdAt, lastUsedAt: c.updatedAt, transports: Array.isArray(c.transports) ? c.transports : [] })) });
}));

router.delete('/passkeys/:id', wrap(async (req, res) => {
  if (!req.userId) throw new HttpError(401, 'unauthorized', 'ログインが必要です');
  const cred = await prisma.credential.findFirst({ where: { id: req.params.id, ownerId: req.userId } });
  if (!cred) throw new HttpError(404, 'not_found', '見つかりません');
  // ログイン手段が無くならないように: 他のパスキーか Google 連携が残る場合だけ削除できる
  const others = await prisma.credential.count({ where: { ownerId: req.userId, id: { not: cred.id } } });
  const google = await prisma.googleIdentity.count({ where: { ownerId: req.userId } });
  if (!others && !google) throw new HttpError(409, 'last_login_method', 'ログインできる手段が無くなるため削除できません。先に別のパスキーを追加するか、Google アカウントを連携してください');
  await prisma.credential.delete({ where: { id: cred.id } });
  res.status(204).end();
}));

router.post('/logout', wrap(async (req, res) => {
  if (req.sessionId) await prisma.session.deleteMany({ where: { id: req.sessionId } });
  res.clearCookie('sid', { path: '/' });
  res.status(204).end();
}));

// テスト専用（NODE_ENV=test の時だけ登録。production では絶対に登録しない）
if (process.env.NODE_ENV === 'test') {
  router.post('/test-login', wrap(async (req, res) => {
    const u = (await owner()) || (await prisma.user.create({ data: {} }));
    await createSession(res, u.id);
    res.json({ ok: true, userId: u.id });
  }));
}

export default router;
