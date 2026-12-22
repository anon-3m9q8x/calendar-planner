// 移行用（一時的）: Render の PostgreSQL（Hyperdrive 経由）から D1 へ全データをコピーする。
// server/worker.js の POST /_migrate（ヘッダ x-migrate-key = シークレット MIGRATE_KEY）から呼ぶ。
// 移行が終わったら、このファイル・/_migrate・HYPERDRIVE バインディング・MIGRATE_KEY を削除する。
// パスキー（Credential）とセッション（Session）は、URL が変わって使えないためコピーしない。
import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaD1 } from '@prisma/adapter-d1';
import pg from 'pg';
// node -e で Prisma.dmmf から作ったモデル定義（Workers では Prisma.dmmf が使えないため）
import MODELS from './migrate-models.json';

const SKIP = new Set(['Credential', 'Session']);
const ORDER = ['User', 'Series']; // 外部キーの参照先を先に

export async function migrateFromPostgres(env) {
  {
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
        // 何度実行してもよいように、既にある行は飛ばす。通知は移行中に定期処理が作った分を Render の内容で上書きする
        let n = 0, dup = 0;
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
          try {
            if (m.name === 'Notification') {
              const { id, ...rest } = data;
              await delegate.upsert({ where: { ownerId_dedupeKey: { ownerId: data.ownerId, dedupeKey: data.dedupeKey } }, create: data, update: rest });
            } else await delegate.create({ data });
            n++;
          } catch (e) {
            if (e && e.code === 'P2002') dup++; else throw e;
          }
        }
        out.push({ table: m.name, src: rows.length, copied: n, existed: dup });
      }
    } catch (e) {
      out.push({ error: String(e && e.message).slice(0, 500) });
    } finally {
      await src.end();
    }
    return out;
  }
}
