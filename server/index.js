import express from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma, HttpError } from './util.js';
import authRouter, { loadSession, requireLogin } from './auth.js';
import dataRouter from './data.js';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const APP_ORIGIN = (process.env.APP_ORIGIN || `http://localhost:${PORT}`).replace(/\/$/, '');
const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// ヘルスチェック（認証不要・ログ対象外）
app.get('/healthz', async (_req, res) => {
  try { await prisma.$queryRaw`SELECT 1`; res.type('text').send('ok'); }
  catch { res.status(503).type('text').send('unavailable'); }
});

// requestId + アクセスログ（メソッド・パス・ステータス・所要時間・requestId のみ）
app.use((req, res, next) => {
  req.id = crypto.randomUUID();
  res.set('X-Request-Id', req.id);
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log(JSON.stringify({ requestId: req.id, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Math.round(ms * 10) / 10 }));
  });
  next();
});

// セキュリティヘッダ
app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
  });
  if (isProd) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

// ---- 機能モジュール（server/mods/*.js）。各モジュールは register(ctx) を export する ----
// ctx.pub   : /api/v1/pub 配下。セッション・CSRF なし。req.rawBody あり（Webhook 署名検証・外部アプリの Bearer 用）
// ctx.auth  : /api/v1/auth 配下に追加するルーター（セッション読込済み・CSRF 検査済み・未ログインでも可）
// ctx.priv  : ログイン必須・CSRF 検査済みのルーター（/api/v1 配下）
// ctx.start : サーバー起動後に呼ばれる関数を登録（定期処理など）
import fs from 'node:fs';
const MOD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mods');
const pub = express.Router(), authExt = express.Router(), priv = express.Router(), starters = [];
pub.use(express.json({ limit: '200kb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
pub.use(express.text({ type: ['text/calendar', 'text/csv', 'text/plain'], limit: '1mb' }));
for (const f of (fs.existsSync(MOD_DIR) ? fs.readdirSync(MOD_DIR) : []).filter(x => x.endsWith('.js')).sort()) {
  const mod = await import(path.join(MOD_DIR, f));
  if (typeof mod.register === 'function') await mod.register({ app, pub, auth: authExt, priv, start: fn => starters.push(fn), prisma, HttpError, APP_ORIGIN, isProd });
}
app.use('/api/v1/pub', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, pub);

// ---- API ----
const api = express.Router();
api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// CSRF: 変更系は X-Requested-With: fetch と Origin == APP_ORIGIN
api.use((req, _res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (req.get('X-Requested-With') !== 'fetch' || req.get('Origin') !== APP_ORIGIN)
      return next(new HttpError(403, 'csrf', '不正なリクエストです（CSRF 検査に失敗しました）'));
  }
  next();
});
api.use(express.json({ limit: '100kb' }));
api.use(cookieParser());
api.use(loadSession);

// 簡易レート制限（認証系: IP ごと 30回/分）
const hits = new Map();
setInterval(() => hits.clear(), 60e3).unref();
const authLimit = (req, _res, next) => {
  const k = req.ip; const n = (hits.get(k) || 0) + 1; hits.set(k, n);
  if (n > 30) return next(new HttpError(429, 'rate_limited', 'リクエストが多すぎます。しばらくしてからお試しください'));
  next();
};
api.use('/auth', authLimit, authExt, authRouter);
api.use(requireLogin, priv, dataRouter);
api.use((_req, _res, next) => next(new HttpError(404, 'not_found', '見つかりません')));

app.use('/api/v1', api);
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'not_found', '見つかりません')));

// ---- 静的配信 + SPA フォールバック（/api 以外の GET のみ）----
// 写真からの移動枠読み取り（端末内 OCR）用のエンジンと日本語データ。npm パッケージをそのまま配信する
const NM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'node_modules');
const vendorOpt = { maxAge: '30d', index: false };
app.use('/vendor/tesseract', express.static(path.join(NM, 'tesseract.js', 'dist'), vendorOpt));
app.use('/vendor/tesseract-core', express.static(path.join(NM, 'tesseract.js-core'), vendorOpt));
app.use('/vendor/tess-lang', express.static(path.join(NM, '@tesseract.js-data', 'jpn', '4.0.0_best_int'), vendorOpt));
app.use(express.static(PUBLIC_DIR, {
  setHeaders: (res, p) => {
    if (p.endsWith('sw.js')) { res.set('Cache-Control', 'no-cache'); res.set('Service-Worker-Allowed', '/'); }
    if (p.endsWith('.webmanifest')) res.type('application/manifest+json');
  },
}));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ---- エラーハンドラ ----
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  let e = err;
  if (!(e instanceof HttpError)) {
    if (err?.type === 'entity.parse.failed') e = new HttpError(400, 'bad_request', 'JSON の形式が不正です');
    else if (err?.type === 'entity.too.large') e = new HttpError(413, 'too_large', 'リクエストが大きすぎます');
    else {
      console.error(JSON.stringify({ requestId: req.id, error: err?.name, code: err?.code }));
      e = new HttpError(500, 'internal', 'サーバーエラーが発生しました');
    }
  }
  res.status(e.status).json({ code: e.code, message: e.message, requestId: req.id, ...e.extra });
});

app.listen(PORT, () => { console.log(JSON.stringify({ msg: 'listening', port: PORT })); for (const fn of starters) { try { fn(); } catch (e) { console.error(JSON.stringify({ msg: 'starter_failed', error: String(e && e.message) })); } } });
