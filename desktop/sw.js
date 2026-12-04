/* ============================================================
 *  Service Worker do dashboard — necessário para o Chrome/Edge
 *  permitirem "Instalar" o site como app no computador.
 *  Estratégia: rede primeiro; se não houver internet, usa a cópia
 *  guardada (a app abre, mas os dados precisam de ligação).
 * ============================================================ */
const CACHE = 'sono-desktop-v1';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  '../shared/config.js',
  '../shared/db.js',
  '../mobile/icons/icon-192.png',
  '../mobile/icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sono-desktop-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // Supabase e CDNs vão direto à rede
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
  );
});
