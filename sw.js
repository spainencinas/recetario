/* Service worker del Recetario.
   Para publicar una versión nueva basta con cambiar VERSION:
   los móviles verán el aviso "Hay una versión nueva" y se actualizan con un toque. */
const VERSION = 'v2.11.0';
const CACHE = 'recetario-' + VERSION;
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'features.js', 'tandas.js', 'voz.js', 'ticket.js', 'googlehome.js', 'invitar.js', 'qrcode.js', 'consumo.js', 'ninos.js', 'casa.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'chef.svg', 'sc-mic.png', 'sc-inv.png', 'sc-menu.png', 'sc-cart.png'];

self.addEventListener('install', (e) => {
  // Siempre lo recién publicado: sin la caché del navegador («reload») ni la copia que GitHub guarda unos
  // 10 minutos (el «?v=» hace que la pida de nuevo). Si no, una versión nueva podía quedarse con archivos viejos.
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map(async (u) => {
    const r = await fetch(`${u}?v=${VERSION}`, { cache: 'reload' });
    if (!r.ok) throw new Error(`${u}: ${r.status}`);
    await c.put(u, r);
  }))));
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
  // «⏹ Parar» en la notificación de la alarma: se para sin abrir la app
  if (e.action === 'parar') {
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => cs.forEach((c) => c.postMessage({ tipo: 'parar-alarma' }))));
    return;
  }
  const url = (e.notification.data && e.notification.data.url) || './#/temporizador';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
      const c = cs.find((x) => x.url.startsWith(self.registration.scope));
      if (c) { if (e.notification.data && e.notification.data.url) c.navigate(new URL(url, self.registration.scope).href).catch(() => {}); return c.focus(); }
      return self.clients.openWindow(url);
    })
  );
});

/* Avisos con la app cerrada (si Android lo permite): caducidades y descongelar */
self.addEventListener('periodicsync', (e) => { if (e.tag === 'avisos') e.waitUntil(checkAvisos()); });
async function checkAvisos() {
  const c = await caches.open('rcdata');
  const r = await c.match('alertas.json'); if (!r) return;
  const d = await r.json();
  const day = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const hoy = day(0), man = day(1);
  const msgs = [];
  for (const it of d.items || []) {
    if (!it.caduca || it.lugar === 'congelador') continue;
    if (it.caduca <= man) msgs.push(`${it.nombre} ${it.caduca < hoy ? 'caducado' : it.caduca === hoy ? 'caduca hoy' : 'caduca mañana'}`);
  }
  if (new Date().getHours() >= 16) for (const x of d.descongelar || []) if (x.fecha === man) msgs.push(`saca del congelador ${x.nombre} para mañana`);
  if (!msgs.length) return;
  const key = hoy + '|' + msgs.join('|');
  const last = await c.match('alertas-ultimo.json');
  if (last && (await last.text()) === key) return;
  await self.registration.showNotification('Recetario: avisos de hoy', { body: msgs.join(' · '), tag: 'avisos', icon: 'icon-192.png', badge: 'icon-192.png', data: { url: './#/inventario' } });
  await c.put('alertas-ultimo.json', new Response(key));
}
