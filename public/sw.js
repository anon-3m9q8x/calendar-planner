/* アプリ殻だけを cache-first で保持する。/api/ は一切キャッシュしない。 */
const VERSION = 'cal-shell-v48';
const SHELL = ['/', '/index.html', '/api.js', '/edit.js', '/drag.js', '/help.js', '/offline.js', '/push.js', '/integrations.js', '/stats.js', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/icon-96.png', '/widget.js', '/backdrop.js', '/theme.css', '/mk-icons.js', '/mk/alert.webp', '/mk/baseball.webp', '/mk/bath.webp', '/mk/birthday.webp', '/mk/camera.webp', '/mk/camp.webp', '/mk/car.webp', '/mk/checkup.webp', '/mk/dayoff.webp', '/mk/game.webp', '/mk/gift.webp', '/mk/guitar.webp', '/mk/heart.webp', '/mk/home.webp', '/mk/hospital.webp', '/mk/live.webp', '/mk/meal.webp', '/mk/movie.webp', '/mk/music.webp', '/mk/party.webp', '/mk/pc.webp', '/mk/pet.webp', '/mk/plan.webp', '/mk/plane.webp', '/mk/restaurant.webp', '/mk/school.webp', '/mk/shop.webp', '/mk/snow.webp', '/mk/soccer.webp', '/mk/star.webp', '/mk/train.webp', '/mk/travel.webp', '/mk/walk.webp', '/mk/work.webp', '/mk/workout.webp', '/bg/spring.webp', '/bg/summer.webp', '/bg/autumn.webp', '/bg/winter.webp'];
// Web Push の受信・通知クリックは sw-push.js（通知担当）に置く
try { importScripts('/sw-push.js'); } catch (e) {}
// アプリ殻は network-first（更新を速く反映）、失敗時のみキャッシュ

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // ネットワークのみ
  const key = req.mode === 'navigate' ? '/' : url.pathname;
  if (!SHELL.includes(key)) return;
  e.respondWith(fetch(req).then((r) => { if (r.ok) { const c = r.clone(); caches.open(VERSION).then((x) => x.put(key, c)); } return r; }).catch(() => caches.match(key)));
});
