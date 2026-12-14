const CACHE_NAME = 'continent-chronicles-v3';

const CORE_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/tokens.css',
  './css/guide.css',
  './css/reader.css',
  './js/app.js',
  './js/guide-view.js',
  './js/reader.js',
  './js/fb2-parser.js',
  './js/zip-reader.js',
  './js/storage.js',
  './data/guide.json',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/art/eink-paper-grain.webp',
  './assets/art/sepia-paper-grain.webp'
];

const OPTIONAL_ASSETS = [
  './assets/art/hero-continent.webp',
  './assets/art/medallion-chronicle.webp',
  './assets/art/art-characters.webp',
  './assets/art/art-bestiary.webp',
  './assets/art/art-map-realms.webp',
  './assets/art/art-glossary-alchemy.webp',
  './fonts/cormorant-garamond-cyrillic-600.woff2',
  './fonts/cormorant-garamond-cyrillic-700.woff2',
  './fonts/literata-cyrillic-400.woff2',
  './fonts/literata-cyrillic-400-italic.woff2',
  './fonts/literata-cyrillic-700.woff2',
  './fonts/pt-serif-cyrillic-400.woff2',
  './fonts/pt-serif-cyrillic-400-italic.woff2',
  './fonts/pt-serif-cyrillic-700.woff2',
  './fonts/merriweather-cyrillic-400.woff2',
  './fonts/merriweather-cyrillic-700.woff2',
  './fonts/lora-cyrillic-400.woff2',
  './fonts/lora-cyrillic-400-italic.woff2',
  './fonts/lora-cyrillic-700.woff2',
  './fonts/pt-sans-cyrillic-400.woff2',
  './fonts/pt-sans-cyrillic-700.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(CORE_SHELL);
      await Promise.allSettled(OPTIONAL_ASSETS.map((url) => cache.add(url)));
    }).then(() => self.skipWaiting())
  );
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
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
