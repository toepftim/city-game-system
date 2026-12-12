const CACHE_NAME = 'city-game-v9';
const CORE_ASSETS = ['./', './index.html', './app.js', './config.js'];

self.addEventListener('install', (event) => {
  const url = new URL(self.location.href);
  const gameAsset = url.searchParams.get('game');
  const assetsToCache = gameAsset ? [...CORE_ASSETS, `./${gameAsset}`] : CORE_ASSETS;

  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(assetsToCache))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request, { ignoreSearch: true });
      const networkFetch = fetch(event.request)
        .then((res) => {
          if (res && res.ok) cache.put(event.request, res.clone());
          return res;
        })
        .catch(() => null);
      return cached || networkFetch;
    })
  );
});
