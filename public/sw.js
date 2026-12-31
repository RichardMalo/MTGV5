/**
 * True Mortgage Math — Lightweight Offline-First Service Worker.
 * Caches app shell & built assets so the calculator opens reliably anywhere, even with zero signal.
 */

const CACHE_NAME = 'truemortgagemath-v5.20';
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.ico',
  '/icon-192.png',
  '/icon-512.png',
  '/wealth/',
  '/wealth/index.html',
  '/wealth/manifest.json',
  '/wealth/favicon.svg',
  '/wealth/icon-192.png',
  '/wealth/icon-512.png',
  '/stocks/',
  '/stocks/index.html',
  '/stocks/manifest.json',
  '/stocks/favicon.svg',
  '/stocks/icon-192.png',
  '/stocks/icon-512.png',
  '/MarginalTax/',
  '/MarginalTax/index.html',
  '/MarginalTax/manifest.json',
  '/MarginalTax/favicon.svg',
  '/MarginalTax/icon-192.png',
  '/MarginalTax/icon-512.png'
];

const HASHED_ASSET_RE = /\/assets\/.+-[A-Za-z0-9_-]{6,}\.(?:js|css|woff2?)$/;

const offlineResponse = () =>
  new Response('Offline', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(PRECACHE_URLS.map((u) => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Navigation requests: network-first so new deployments appear immediately, offline fallback to matching app shell
  if (request.mode === 'navigate') {
    const pathLower = url.pathname.toLowerCase();
    const isWealth = pathLower === '/wealth' || pathLower.startsWith('/wealth/');
    const isStocks = pathLower === '/stocks' || pathLower.startsWith('/stocks/');
    const isTax = pathLower === '/marginaltax' || pathLower.startsWith('/marginaltax/');
    const shellKey = isTax
      ? '/MarginalTax/index.html'
      : isStocks
        ? '/stocks/index.html'
        : isWealth
          ? '/wealth/index.html'
          : '/index.html';
    const fallbackUrl = isTax ? '/MarginalTax/' : isStocks ? '/stocks/' : isWealth ? '/wealth/' : '/';
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && !response.redirected && response.type === 'basic') {
            const copy = response.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(shellKey, copy))
                .catch(() => {})
            );
          }
          return response;
        })
        .catch(() =>
          caches
            .match(shellKey)
            .then((cached) => cached || caches.match(fallbackUrl))
            .then((cached) => cached || offlineResponse())
        )
    );
    return;
  }

  // Hashed build assets (./assets/*-<hash>.js|css): immutable cache-first with safe offline fallback
  if (HASHED_ASSET_RE.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((response) => {
            if (response && response.ok && !response.redirected && response.type === 'basic') {
              const copy = response.clone();
              event.waitUntil(
                caches
                  .open(CACHE_NAME)
                  .then((cache) => cache.put(request, copy))
                  .catch(() => {})
              );
            }
            return response;
          })
          .catch(() => caches.match(request).then((fallback) => fallback || offlineResponse()));
      })
    );
    return;
  }

  // Unhashed static assets (manifest, icons, favicon, og-image): stale-while-revalidate so updates propagate cleanly
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok && !response.redirected && response.type === 'basic') {
            const copy = response.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(request, copy))
                .catch(() => {})
            );
          }
          return response;
        })
        .catch(() => cached || offlineResponse());
      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return networkFetch;
    })
  );
});
