// Поднимать при каждой правке приложения, вместе с VERSION в app.js.
const VERSION = '1.19';
const FILES = ['./', 'index.html', 'style.css', 'theme.js', 'font-cyr.woff2', 'font-lat.woff2', 'app.js', 'board.js', 'bell.js', 'logic.js', 'db.js', 'duels.js', 'diary.js', 'diary-view.js', 'reps.js', 'camera.js', 'sync.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
// Распознавание для камеры (около 10 МБ) качаем при первом включении и храним между версиями.
const POSE = 'pose-1.5.0';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== POSE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  if (new URL(e.request.url).pathname.includes('/pose/')) {
    e.respondWith(caches.open(POSE).then(async (c) => {
      const old = await c.match(e.request);
      if (old) return old;
      const r = await fetch(e.request);
      if (!r.ok) return r;
      // Сначала скачиваем целиком: запись большого файла в кэш прямо из сети у Chrome обрывалась, и камера не открывалась.
      const body = await r.arrayBuffer();
      const copy = () => new Response(body, { headers: { 'Content-Type': r.headers.get('Content-Type') ?? 'application/octet-stream' } });
      await c.put(e.request, copy()).catch(() => {}); // нет места: в другой раз скачаем снова
      return copy();
    }));
    return;
  }
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r ?? fetch(e.request)));
});
