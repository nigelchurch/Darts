// Raise VERSION with every change to the app: it is the build number, and it is what makes phones update.
const VERSION = 7;
const CACHE = `darts-${VERSION}`;
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'sync.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/nova.png'];
const LIVE_SERVER = /^55\d\d$/.test(self.location.port); // while developing (ports 55xx), always show the latest edit

self.addEventListener('install', e => {
  // 'reload' = straight from the server: GitHub Pages lets browsers reuse files for 10 minutes
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('darts-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const cached = () => caches.match(e.request, { ignoreSearch: true });
  e.respondWith(LIVE_SERVER
    ? fetch(e.request, { cache: 'no-cache' }).catch(cached)
    : cached().then(r => r || fetch(e.request)));
});
