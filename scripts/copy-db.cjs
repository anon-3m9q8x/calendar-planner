// 移行用: 元の DB（SRC_DATABASE_URL、なければ DATABASE_URL）の全テーブルを、新しい DB（DEST_DATABASE_URL）にコピーする。
// 先に新しい DB へ `prisma migrate deploy` でテーブルを作っておくこと。コピー先のテーブルは空である前提。
// 型（uuid・配列・JSON・bytea・日時）は PostgreSQL の json_populate_recordset に任せる。
// SKIP_TABLES=Credential,Session のように指定したテーブルはコピーしない（ドメインが変わるとパスキーとセッションは使えないため）。
const { PrismaClient } = require('@prisma/client');
const src = new PrismaClient({ datasourceUrl: process.env.SRC_DATABASE_URL || process.env.DATABASE_URL });
const dst = new PrismaClient({ datasourceUrl: process.env.DEST_DATABASE_URL });
(async () => {
  const tables = (await src.$queryRawUnsafe(
    "select tablename as t from pg_tables where schemaname = 'public' and tablename <> '_prisma_migrations'")).map((r) => r.t);
  // 外部キーの参照先を先にコピーする
  const deps = await src.$queryRawUnsafe(`select cl.relname as t, rf.relname as r from pg_constraint c
    join pg_class cl on cl.oid = c.conrelid join pg_class rf on rf.oid = c.confrelid
    join pg_namespace n on n.oid = cl.relnamespace where c.contype = 'f' and n.nspname = 'public'`);
  const order = [], seen = new Set();
  const visit = (t) => { if (seen.has(t)) return; seen.add(t); for (const d of deps) if (d.t === t && d.r !== t) visit(d.r); order.push(t); };
  const skip = new Set(String(process.env.SKIP_TABLES || '').split(',').filter(Boolean));
  tables.filter((t) => !skip.has(t)).sort().forEach(visit);
  await dst.$transaction(async (tx) => {
    for (const t of order) {
      const [{ j }] = await src.$queryRawUnsafe(`select coalesce(json_agg(x), '[]'::json)::text as j from "${t}" x`);
      const n = await tx.$executeRawUnsafe(`insert into "${t}" select * from json_populate_recordset(null::"${t}", $1::json)`, j);
      const [{ c }] = await src.$queryRawUnsafe(`select count(*)::int as c from "${t}"`);
      console.log(JSON.stringify({ table: t, src: c, copied: n }));
      if (n !== c) throw new Error(`count mismatch: ${t}`);
    }
  }, { timeout: 120000, maxWait: 20000 });
  console.log('copy done');
})().catch((e) => { console.error('copy failed', e && e.message); process.exitCode = 1; })
  .finally(() => Promise.all([src.$disconnect(), dst.$disconnect()]));
