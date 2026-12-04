// Google ログイン（OIDC 認可コード + PKCE + state + nonce）。
// 環境変数 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET。リダイレクト URI は `${APP_ORIGIN}/api/v1/pub/google/callback`。
import crypto from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { wrap, sha256 } from '../util.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const ISS = ['https://accounts.google.com', 'accounts.google.com'];
const TTL = 10 * 60e3, SESSION_DAYS = 30, COOKIE = 'gst', CPATH = '/api/v1/pub/google';
const cfg = () => ({ id: process.env.GOOGLE_CLIENT_ID || '', secret: process.env.GOOGLE_CLIENT_SECRET || '' });
const enabled = () => { const c = cfg(); return !!(c.id && c.secret); };
// pub には cookie-parser が掛かっていないので自前で読む
const cookie = (req, name) => {
  if (req.cookies && name in req.cookies) return req.cookies[name];
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; } }
  }
  return null;
};
const b64u = (n) => crypto.randomBytes(n).toString('base64url');

export async function register({ pub, auth, prisma, APP_ORIGIN, isProd }) {
  const pending = new Map(); // state -> { verifier, nonce, mode, userId, exp, bind }
  setInterval(() => { const n = Date.now(); for (const [k, v] of pending) if (v.exp < n) pending.delete(k); }, 60e3).unref();
  const redirectUri = () => `${APP_ORIGIN}/api/v1/pub/google/callback`;
  const back = (res, q) => res.redirect(302, '/' + (q ? '?' + q : ''));

  // auth.js の createSession と同じ形式（auth.js は編集しないため同じ処理をここに置く）
  async function createSession(res, userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    await prisma.session.create({ data: { ownerId: userId, idHash: sha256(token), expiresAt: new Date(Date.now() + SESSION_DAYS * 864e5) } });
    res.cookie('sid', token, { httpOnly: true, sameSite: 'strict', secure: isProd, maxAge: SESSION_DAYS * 864e5, path: '/' });
  }
  // pub にはセッションが無いので sid Cookie を自分で読む
  async function sessionUser(req) {
    const t = cookie(req, 'sid');
    if (!t || typeof t !== 'string' || t.length >= 100) return null;
    const s = await prisma.session.findUnique({ where: { idHash: sha256(t) } });
    return s && s.expiresAt > new Date() ? s.ownerId : null;
  }

  auth.get('/google/config', wrap(async (_req, res) => {
    const linked = (await prisma.googleIdentity.count()) > 0;
    res.json({ enabled: enabled(), linked });
  }));

  // 初回設定: まだ誰も Google を連携していない時だけ、SETUP_TOKEN を確認して Google の認可画面の URL を返す。
  // トークンは URL に載せないよう POST で受け取る。認可後の callback でオーナーとして連携しログインする。
  auth.post('/google/setup', wrap(async (req, res) => {
    if (!enabled()) return res.status(503).json({ code: 'not_configured', message: 'Google ログインがサーバーで未設定です' });
    if ((await prisma.googleIdentity.count()) > 0)
      return res.status(403).json({ code: 'already_setup', message: 'すでに Google アカウントが登録されています。「Google でログイン」を使ってください' });
    const tok = req.body && req.body.setupToken, expected = process.env.SETUP_TOKEN || '';
    const ok = expected && typeof tok === 'string' && tok.length === expected.length && crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(expected));
    if (!ok) return res.status(403).json({ code: 'forbidden', message: 'セットアップ用トークンが正しくありません' });
    res.json({ url: begin(res, 'setup', null) });
  }));
  function begin(res, mode, userId) {
    const state = b64u(32), nonce = b64u(32), verifier = b64u(48), bind = b64u(16);
    pending.set(state, { verifier, nonce, mode, userId, bind, exp: Date.now() + TTL });
    // state をこのブラウザに結び付ける短命 Cookie（Google からのトップレベル GET で送られるよう Lax）
    res.cookie(COOKIE, bind, { httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: TTL, path: CPATH });
    const q = new URLSearchParams({
      client_id: cfg().id, redirect_uri: redirectUri(), response_type: 'code', scope: 'openid email',
      state, nonce, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256', prompt: 'select_account',
    });
    return `${AUTH_URL}?${q}`;
  }
  auth.get('/google/status', wrap(async (req, res) => {
    if (!req.userId) return res.status(401).json({ code: 'unauthorized', message: 'ログインが必要です' });
    const g = await prisma.googleIdentity.findFirst({ where: { ownerId: req.userId } });
    res.json({ enabled: enabled(), linked: !!g, email: g?.email || '' });
  }));
  auth.delete('/google/link', wrap(async (req, res) => {
    if (!req.userId) return res.status(401).json({ code: 'unauthorized', message: 'ログインが必要です' });
    await prisma.googleIdentity.deleteMany({ where: { ownerId: req.userId } });
    res.status(204).end();
  }));

  pub.get('/google/start', wrap(async (req, res) => {
    if (!enabled()) return back(res, 'gerr=not_configured');
    const mode = req.query.mode === 'link' ? 'link' : 'login';
    let userId = null;
    if (mode === 'link') { userId = await sessionUser(req); if (!userId) return back(res, 'gerr=login_required'); }
    res.redirect(302, begin(res, mode, userId));
  }));

  pub.get('/google/callback', wrap(async (req, res) => {
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const p = state && pending.get(state);
    if (state) pending.delete(state);
    const bind = cookie(req, COOKIE);
    res.clearCookie(COOKIE, { path: CPATH });
    if (!p || p.exp < Date.now() || !bind || bind !== p.bind) return back(res, 'gerr=state');
    if (req.query.error) return back(res, 'gerr=denied');
    if (!enabled()) return back(res, 'gerr=not_configured');
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) return back(res, 'gerr=verify');
    let claims;
    try {
      const r = await fetch(TOKEN_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: cfg().id, client_secret: cfg().secret, redirect_uri: redirectUri(), grant_type: 'authorization_code', code_verifier: p.verifier }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.id_token) throw new Error('token');
      ({ payload: claims } = await jwtVerify(j.id_token, JWKS, { issuer: ISS, audience: cfg().id }));
      if (claims.nonce !== p.nonce || !claims.sub || claims.email_verified !== true) throw new Error('claims');
    } catch { return back(res, 'gerr=verify'); }
    const sub = String(claims.sub), email = String(claims.email || '');
    const g = await prisma.googleIdentity.findUnique({ where: { sub } });
    if (p.mode === 'link') {
      // sid は SameSite=Strict で Google からの遷移では届かないため、開始時に確認したユーザーを使う（state は Cookie で同一ブラウザに束縛済み）
      const uid = p.userId;
      if (!uid) return back(res, 'gerr=login_required');
      if (g && g.ownerId !== uid) return back(res, 'gerr=in_use');
      if (g) await prisma.googleIdentity.update({ where: { sub }, data: { email } });
      else await prisma.googleIdentity.create({ data: { sub, ownerId: uid, email } });
      return back(res, 'glinked=1#prefs');
    }
    if (p.mode === 'setup') {
      // 初回設定: 連携がまだ1件も無い時だけ。既存オーナー（パスキー登録済みのユーザー）がいればそれに、いなければ作成して連携
      const uid = await prisma.$transaction(async (tx) => {
        if ((await tx.googleIdentity.count()) > 0) return null;
        const u = (await tx.user.findFirst({ orderBy: { createdAt: 'asc' } })) || (await tx.user.create({ data: {} }));
        await tx.googleIdentity.create({ data: { sub, ownerId: u.id, email } });
        return u.id;
      });
      if (!uid) return back(res, 'gerr=already_setup');
      await createSession(res, uid);
      return back(res, '');
    }
    // mode=login: 登録済みの sub だけ。メールアドレスでは判定しない。新規ユーザーは作らない
    if (!g) return back(res, 'gerr=not_linked');
    const u = await prisma.user.findUnique({ where: { id: g.ownerId } });
    if (!u) return back(res, 'gerr=not_linked');
    await createSession(res, u.id);
    back(res, '');
  }));
}
