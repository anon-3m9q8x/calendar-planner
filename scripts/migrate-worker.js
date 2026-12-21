// 移行用の一時 Worker: Render の PostgreSQL（Hyperdrive 経由）から D1 へ全データをコピーする。
// POST /run（ヘッダ x-migrate-key = MIGRATE_KEY）で実行。移行が終わったら Worker ごと削除する。
// パスキー（Credential）とセッション（Session）は、URL が変わって使えないためコピーしない。
import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaD1 } from '@prisma/adapter-d1';
import pg from 'pg';
// node -e で Prisma.dmmf から作ったモデル定義（Workers では Prisma.dmmf が使えないため）
import MODELS from './migrate-models.json';

const SKIP = new Set(['Credential', 'Session']);
const ORDER = ['User', 'Series']; // 外部キーの参照先を先に

export default {
  async fetch(req, env) {
    if (req.method !== 'POST' || req.headers.get('x-migrate-key') !== env.MIGRATE_KEY) return new Response('forbidden', { status: 403 });
    const db = new PrismaClient({ adapter: new PrismaD1(env.DB) });
    const src = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
    await src.connect();
    const out = [];
    try {
      const models = MODELS.filter((m) => !SKIP.has(m.name))
        .sort((a, b) => ((ORDER.indexOf(a.name) + 1 || 99) - (ORDER.indexOf(b.name) + 1 || 99)));
      for (const m of models) {
        const { rows } = await src.query(`select * from "${m.name}"`);
        const delegate = db[m.name[0].toLowerCase() + m.name.slice(1)];
        const already = await delegate.count();
        if (already) { out.push({ table: m.name, src: rows.length, skipped: `dest has ${already}` }); continue; }
        let n = 0;
        for (const r of rows) {
          const data = {};
          for (const f of m.fields) {
            let v = r[f.name];
            if (v === undefined) continue;
            if (v !== null && f.type === 'BigInt') v = BigInt(v);
            if (v !== null && f.type === 'Bytes') v = new Uint8Array(v);
            if (v === null && f.type === 'Json') v = f.isRequired ? [] : Prisma.DbNull;
            data[f.name] = v;
          }
          await delegate.create({ data });
          n++;
        }
        out.push({ table: m.name, src: rows.length, copied: n });
      }
    } catch (e) {
      out.push({ error: String(e && e.message).slice(0, 500) });
    } finally {
      await src.end();
    }
    return Response.json(out);
  },
};
