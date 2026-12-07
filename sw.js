// Network first, cache as offline fallback: a new version is picked up at the next launch,
// all files from the same release, and the app still opens without connection.
// Bump CACHE at every release so the old copy is dropped.
const CACHE = 'diario-pasti-v1.1.1';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './app.css',
  './app.js', './charts.js', './db.js', './fatsecret.js', './foods.js', './lexicon.js', './llm.js', './match.js', './nutrition.js',
  './off.js', './prompts.js', './resolve.js', './scan.js', './ui.js', './voice.js',
  './ciqual.json', './icon-192.png', './icon-512.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache, so the precache never mixes old and new files.
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      // 'no-cache' revalidates with the server (a cheap 304 when nothing changed).
      // A navigation request cannot be cloned with new options: rebuild it from the URL.
      const req = e.request.mode === 'navigate' ? new Request(url.href, { cache: 'no-cache' }) : new Request(e.request, { cache: 'no-cache' });
      const res = await fetch(req);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      return cached || Response.error();
    }
  })());
});
