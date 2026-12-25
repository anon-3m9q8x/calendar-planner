// アプリ本体（Express）。起動は server/index.js（Node・ローカル）と server/worker.js（Cloudflare Workers）
import express from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import { prisma, prismaMiddleware, HttpError } from './util.js';
import authRouter, { loadSession, requireLogin } from './auth.js';
import dataRouter from './data.js';
import * as modActuals from './mods/actuals.js';
import * as modAnniversaries from './mods/anniversaries.js';
import * as modDaytodos from './mods/daytodos.js';
import * as modGoogle from './mods/google.js';
import * as modIntegrations from './mods/integrations.js';
import * as modNotify from './mods/notify.js';
import * as modTravel from './mods/travel.js';
import * as modWork from './mods/work.js';

export const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const APP_ORIGIN = (process.env.APP_ORIGIN || `http://localhost:${PORT}`).replace(/\/$/, '');

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const clientIp = (req) => req.get('cf-connecting-ip') || req.ip;

// リクエストごとの DB クライアント（以降の処理の prisma はこれを使う）
app.use(prismaMiddleware);

// ヘルスチェック（認証不要・ログ対象外）
app.get('/healthz', async (_req, res) => {
  try { await prisma.$queryRaw`SELECT 1`; res.type('text').send('ok'); }
  catch { res.status(503).type('text').send('unavailable'); }
});

// requestId + アクセスログ（メソッド・パス・ステータス・所要時間・requestId のみ）
app.use((req, res, next) => {
  req.id = crypto.randomUUID();
  res.set('X-Request-Id', req.id);
  const t0 = performance.now();
  res.on('finish', () => {
    const ms = performance.now() - t0;
    console.log(JSON.stringify({ requestId: req.id, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Math.round(ms * 10) / 10 }));
  });
  next();
});

// セキュリティヘッダ
app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'",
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
// ctx.cron  : 1分ごとに呼ばれる定期処理を登録（Node では setInterval、Workers では Cron Trigger から呼ぶ）
// 新しいモジュールを追加したら下の MODS にも加える（Workers ではフォルダを読めないため）
const MODS = [modActuals, modAnniversaries, modDaytodos, modGoogle, modIntegrations, modNotify, modTravel, modWork];
const pub = express.Router(), authExt = express.Router(), priv = express.Router();
export const cronJobs = [];
pub.use(express.json({ limit: '200kb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
pub.use(express.text({ type: ['text/calendar', 'text/csv', 'text/plain'], limit: '1mb' }));
for (const mod of MODS) {
  if (typeof mod.register === 'function') await mod.register({ app, pub, auth: authExt, priv, cron: fn => cronJobs.push(fn), prisma, HttpError, APP_ORIGIN, isProd });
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

// 簡易レート制限（認証系: IP ごと 30回/分。インスタンスのメモリ上の目安）
let hits = new Map(), hitsAt = Date.now();
const authLimit = (req, _res, next) => {
  if (Date.now() - hitsAt > 60e3) { hits = new Map(); hitsAt = Date.now(); }
  const k = clientIp(req); const n = (hits.get(k) || 0) + 1; hits.set(k, n);
  if (n > 30) return next(new HttpError(429, 'rate_limited', 'リクエストが多すぎます。しばらくしてからお試しください'));
  next();
};
api.use('/auth', authLimit, authExt, authRouter);
api.use(requireLogin, priv, dataRouter);
api.use((_req, _res, next) => next(new HttpError(404, 'not_found', '見つかりません')));

app.use('/api/v1', api);
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'not_found', '見つかりません')));

// ---- 静的配信（public/）はここでは扱わない ----
// Workers では Cloudflare の静的アセット配信（wrangler.jsonc の assets、ヘッダは public/_headers）、
// Node では server/index.js が担当する。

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
