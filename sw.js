const CACHE = 'fap-v9';
const FILES = ['./', 'index.html', 'css/app.css?v=9', 'js/dtc.js?v=9', 'js/ecu.js?v=9', 'js/elm.js?v=9', 'js/app.js?v=9', 'icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
// sieť najprv (aby sa aktualizácie prejavili hneď), offline zo zálohy
self.addEventListener('fetch', e => {
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
