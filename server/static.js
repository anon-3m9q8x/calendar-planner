// Workers 用: public/ の静的ファイルを KV（env.STATIC）から返す。見つからない GET は index.html（SPA）。
export const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};
const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json', webmanifest: 'application/manifest+json', svg: 'image/svg+xml',
  png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', ico: 'image/x-icon', txt: 'text/plain; charset=utf-8',
};

export async function serveStatic(request, kv) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });
  let key = decodeURIComponent(new URL(request.url).pathname);
  if (key.endsWith('/')) key += 'index.html';
  let r = await kv.getWithMetadata(key, 'arrayBuffer');
  if (r.value === null) { key = '/index.html'; r = await kv.getWithMetadata(key, 'arrayBuffer'); }
  if (r.value === null) return new Response('Not Found', { status: 404 });
  const ext = key.split('.').pop().toLowerCase();
  const etag = `"${(r.metadata && r.metadata.etag) || ''}"`;
  const h = new Headers({ ...SECURITY_HEADERS, 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'Content-Type': TYPES[ext] || 'application/octet-stream', ETag: etag });
  // 画面のコード（html/js/css 等）は毎回確認（ETag で変更が無ければ 304）。画像は 1 日
  if (['html', 'js', 'css', 'webmanifest', 'json'].includes(ext)) h.set('Cache-Control', 'no-cache');
  else h.set('Cache-Control', 'public, max-age=86400');
  if (key === '/sw.js') h.set('Service-Worker-Allowed', '/');
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers: h });
  return new Response(request.method === 'HEAD' ? null : r.value, { headers: h });
}
