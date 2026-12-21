// Cloudflare Workers で動かす入口。Express アプリ（server/app.js）を Node 互換の HTTP サーバーとして動かす。
// DB は Cloudflare D1（binding: DB）。
import { httpServerHandler } from 'cloudflare:node';
import { env } from 'cloudflare:workers';
import { PrismaClient } from '@prisma/client';
import { PrismaD1 } from '@prisma/adapter-d1';
import { setPrismaFactory, withPrisma } from './util.js';
import { serveStatic } from './static.js';

// D1 のバインディングはリクエストをまたいで使えるので、クライアントは 1 つを使い回す。
// D1 は対話型トランザクション（$transaction(async (tx) => ...)）に対応していないため、
// その場合は同じクライアントで順に実行する（不可分ではない。整合性は各処理の version 確認で守る）。
// 配列を渡す $transaction([...]) は D1 のバッチとしてそのまま実行される。
let client = null;
setPrismaFactory(() => {
  if (!client) {
    const base = new PrismaClient({ adapter: new PrismaD1(env.DB) });
    client = new Proxy(base, {
      get(t, k) {
        if (k === '$transaction') return (arg, opts) => (typeof arg === 'function' ? arg(client) : t.$transaction(arg, opts));
        const v = t[k];
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  }
  return { client, close: async () => {} };
});

const { app, PORT, cronJobs } = await import('./app.js');
app.listen(PORT);
const http = httpServerHandler({ port: PORT });

export default {
  async fetch(req, e, ctx) {
    const p = new URL(req.url).pathname;
    // 移行用（一時的）: Render の DB から D1 へコピー。MIGRATE_KEY が設定されている間だけ有効
    if (p === '/_migrate' && req.method === 'POST' && e.MIGRATE_KEY && e.HYPERDRIVE) {
      if (req.headers.get('x-migrate-key') !== e.MIGRATE_KEY) return new Response('forbidden', { status: 403 });
      const { migrateFromPostgres } = await import('./migrate.js');
      return Response.json(await migrateFromPostgres(e));
    }
    if (p === '/healthz' || p === '/api' || p.startsWith('/api/')) return http.fetch(req, e, ctx);
    return serveStatic(req, e.STATIC);
  },
  // 1分ごとの定期処理（通知など）
  async scheduled(_controller, _env, ctx) {
    ctx.waitUntil(withPrisma(async () => { for (const fn of cronJobs) await fn(); })
      .catch((e) => console.error(JSON.stringify({ msg: 'cron_failed', error: String(e && e.message) }))));
  },
};
