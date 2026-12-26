// Pages, scripts and data: network first, so new lineups show at once. Pictures and fonts: cache first.
// Clips always come from the network (they need range requests).
const CACHE = 'cs2u-v2';
const CORE = ['./', 'css/style.css', 'js/app.js', 'data/maps.json', 'data/lineups.json', 'manifest.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.endsWith('.mp4')) return;
  const put = r => { if (r.status === 200) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; };
  e.respondWith(/\.(webp|woff2|svg)$/.test(u.pathname)
    ? caches.match(e.request).then(h => h || fetch(e.request).then(put))
    : fetch(e.request).then(put).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
