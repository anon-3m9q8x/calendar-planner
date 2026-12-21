// Cloudflare Workers で動かす入口。Express アプリ（server/app.js）を Node 互換の HTTP サーバーとして動かす。
// DB は Hyperdrive（binding: HYPERDRIVE）経由の PostgreSQL。接続はリクエストごとに作って閉じる。
import { httpServerHandler } from 'cloudflare:node';
import { env } from 'cloudflare:workers';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { setPrismaFactory, withPrisma } from './util.js';
import { serveStatic } from './static.js';

setPrismaFactory(() => {
  const pool = new pg.Pool({ connectionString: env.HYPERDRIVE.connectionString, max: 3 });
  const client = new PrismaClient({ adapter: new PrismaPg(pool) });
  return { client, close: () => pool.end() };
});

const { app, PORT, cronJobs } = await import('./app.js');
app.listen(PORT);
const http = httpServerHandler({ port: PORT });

export default {
  fetch(req, e, ctx) {
    const p = new URL(req.url).pathname;
    if (p === '/healthz' || p === '/api' || p.startsWith('/api/')) return http.fetch(req, e, ctx);
    return serveStatic(req, e.STATIC);
  },
  // 1分ごとの定期処理（通知など）
  async scheduled(_controller, _env, ctx) {
    ctx.waitUntil(withPrisma(async () => { for (const fn of cronJobs) await fn(); })
      .catch((e) => console.error(JSON.stringify({ msg: 'cron_failed', error: String(e && e.message) }))));
  },
};
