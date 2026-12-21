// public/ の静的ファイルを Workers KV（binding STATIC）に上げる。キーはパス（例 /index.html）、metadata に etag。
// 使い方: node scripts/upload-static.mjs [--local]   （--local は wrangler dev 用のローカル KV）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = path.resolve('public');
const files = [];
(function walk(d) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p); else files.push(p);
  }
})(root);
const items = files.map((p) => {
  const buf = fs.readFileSync(p);
  return { key: '/' + path.relative(root, p).split(path.sep).join('/'), value: buf.toString('base64'), base64: true,
    metadata: { etag: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16) } };
});
const tmp = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'static-')), 'kv.json');
fs.writeFileSync(tmp, JSON.stringify(items));
const where = process.argv.includes('--local') ? '--local' : '--remote';
execFileSync('npx', ['wrangler', 'kv', 'bulk', 'put', tmp, '--binding', 'STATIC', where], { stdio: 'inherit' });
console.log(`uploaded ${items.length} files`);
