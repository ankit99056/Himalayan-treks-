/* Himalayan Treks service worker: lets the app open fast and show the last page when offline.
   It never stores bookings, accounts, prices or the admin page. */
const CACHE = 'ht-shell-v10';
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/', '/icons/icon-192.png'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/admin') || u.pathname === '/healthz') return;
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).then(res => { if (res.ok && u.pathname === '/') { const copy = res.clone(); caches.open(CACHE).then(c => c.put('/', copy)); } return res; })
      .catch(() => caches.match('/').then(m => m || new Response('You are offline. Please reconnect and try again.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))));
    return;
  }
  if (u.pathname.startsWith('/icons/')) e.respondWith(caches.match(r).then(m => m || fetch(r)));
});
