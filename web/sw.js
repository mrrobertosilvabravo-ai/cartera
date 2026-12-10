// Service worker de Mi cartera.
//
// Permite instalar el panel como app y abrirlo sin conexión: guarda una copia
// de la página y la usa solo si no hay internet. Con internet siempre se carga
// la última versión publicada. Los datos sin conexión los guarda el propio
// panel (lo último que leyó de Supabase).
const CACHE = 'mi-cartera-v2';   // cámbialo (v2, v3…) si cambias la lista BASE
const BASE = [
  './', 'index.html', 'app.js', 'config.js', 'manifest.webmanifest',
  'compartido/modelo.js', 'compartido/series.js', 'compartido/ajustes.js', 'compartido/capital.js',
  'vendor/supabase-2.120.0.js', 'icons/icono-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  // Solo los archivos del panel; Supabase y las fuentes de letra pasan directo.
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  if (/\/(rest|auth|functions)\/v1\//.test(u.pathname)) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((r) => {
        if (r.ok) { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })
        .then((r) => r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))),
  );
});
