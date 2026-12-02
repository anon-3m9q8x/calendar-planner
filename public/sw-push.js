/* sw-push: Web Push の受信と通知クリック（sw.js から importScripts） */
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: '予定の通知', body: e.data ? e.data.text() : '' }; }
  const title = d.title || '予定の通知';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '', tag: d.tag || undefined, renotify: false, icon: '/icon.svg', badge: '/icon.svg',
    data: { url: d.url || '/', id: d.id || null },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const same = cs.find((c) => new URL(c.url).origin === self.location.origin);
    if (same) return same.focus().then((c) => (c && c.url !== url && 'navigate' in c ? c : c));
    return self.clients.openWindow(url);
  }));
});
