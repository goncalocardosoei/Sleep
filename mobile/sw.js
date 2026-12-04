/* ============================================================
 *  Service Worker — permite abrir a app sem internet.
 *  Estratégia: "rede primeiro, cache como reserva" para os
 *  ficheiros da app. Os pedidos ao Supabase NÃO passam pela
 *  cache (o app.js trata do modo offline com localStorage).
 *
 *  Se mudares ficheiros e o telemóvel não atualizar, aumenta
 *  o número da versão abaixo.
 * ============================================================ */
const CACHE = 'sono-mobile-v1';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  '../shared/config.js',
  '../shared/db.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sono-mobile-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Só tratamos GETs do nosso próprio site (o Supabase vai sempre direto à rede)
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
  );
});
