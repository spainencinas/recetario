/* Service worker del Recetario.
   Para publicar una versión nueva basta con cambiar VERSION:
   los móviles verán el aviso "Hay una versión nueva" y se actualizan con un toque. */
const VERSION = 'v1.4.0';
const CACHE = 'recetario-' + VERSION;
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'features.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'chef.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('recetario-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // OneDrive, Microsoft y Gemini van siempre por red
  // La app abierta desde "Compartir" o al volver del inicio de sesión lleva parámetros: servir la página principal
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('index.html').then((r) => r || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
      const c = cs.find((x) => x.url.startsWith(self.registration.scope));
      return c ? c.focus() : self.clients.openWindow('./#/temporizador');
    })
  );
});
