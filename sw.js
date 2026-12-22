const CACHE = 'fap-v47';
const FILES = ['./', 'index.html', 'css/app.css?v=47', 'js/dtc.js?v=47', 'js/ecu.js?v=47', 'js/elm.js?v=47', 'js/extras.js?v=47', 'js/drive.js?v=47', 'js/app.js?v=47', 'icon.svg', 'awake.mp4', 'manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(/* len vlastné – na rovnakej adrese bežia aj iné appky */ k.filter(x => x.startsWith('fap-') && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
// sieť najprv (aby sa aktualizácie prejavili hneď), offline zo zálohy
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.searchParams.has('u')) return; // ?u= je kontrola novej verzie
  e.respondWith(fetch(e.request, { cache: 'no-cache' })
    .then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; })
    .catch(() => caches.open(CACHE).then(c => c.match(e.request)).then(r => r || (e.request.mode === 'navigate' ? caches.open(CACHE).then(c => c.match('index.html')) : Response.error()))));
});
