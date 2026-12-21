// Node で動かす入口（ローカル開発用）。本番は Cloudflare Workers（server/worker.js）
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { setPrismaFactory, withPrisma } from './util.js';

// 1 つのクライアントを使い回す
const client = new PrismaClient();
setPrismaFactory(() => ({ client, close: async () => {} }));

const { app, PORT, cronJobs } = await import('./app.js');
const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const outer = express();
outer.disable('x-powered-by');
outer.use(app);
// ---- 静的配信 + SPA フォールバック（/api 以外の GET のみ）----
outer.use((req, res, next) => (req.path === '/_headers' ? res.status(404).end() : next()));
outer.use(express.static(PUBLIC_DIR, {
  setHeaders: (res, p) => {
    if (p.endsWith('sw.js')) { res.set('Cache-Control', 'no-cache'); res.set('Service-Worker-Allowed', '/'); }
    if (p.endsWith('.webmanifest')) res.type('application/manifest+json');
  },
}));
outer.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

const tick = () => withPrisma(async () => { for (const fn of cronJobs) await fn(); })
  .catch((e) => console.error(JSON.stringify({ msg: 'cron_failed', error: String(e && e.message) })));

outer.listen(PORT, () => {
  console.log(JSON.stringify({ msg: 'listening', port: PORT }));
  setTimeout(tick, 2000).unref();
  setInterval(tick, 60000).unref();
});
