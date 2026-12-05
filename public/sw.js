// Service worker: shows push notifications and opens the right purchase when you tap one.
const SHELL = 'spend-shell-v1';
const FILES = ['/', '/style.css', '/app.js', '/manifest.webmanifest', '/icon-192.png'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  // Network first so updates show up; fall back to the cached shell offline.
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'New purchase', body: 'Tap to rate it.' }; }
  e.waitUntil((async () => {
    // iOS requires every push to show a notification.
    await self.registration.showNotification(d.title || 'New purchase', {
      body: d.body || '', tag: d.tag || 'purchase', renotify: true, requireInteraction: true,
      icon: '/icon-192.png', badge: '/icon-192.png', data: { url: d.url || '/', id: d.id },
    });
    if (typeof d.badge === 'number' && self.navigator.setAppBadge) { try { await self.navigator.setAppBadge(d.badge); } catch { /* ignore */ } }
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { await c.focus(); c.navigate && (await c.navigate(url).catch(() => {})); return; } }
    await self.clients.openWindow(url);
  })());
});
