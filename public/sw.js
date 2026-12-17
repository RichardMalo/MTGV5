/**
 * True Mortgage Math — Lightweight Offline-First Service Worker.
 * Caches app shell & built assets so the calculator opens reliably anywhere, even with zero signal.
 */

const CACHE_NAME = 'truemortgagemath-v5.13';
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
  '/stocks/',
  '/stocks/index.html',
  '/stocks/manifest.json',
  '/stocks/favicon.svg',
  '/MarginalTax/',
  '/MarginalTax/index.html',
  '/MarginalTax/manifest.json',
  '/MarginalTax/favicon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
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
    const isWealth = url.pathname === '/wealth' || url.pathname.startsWith('/wealth/');
    const isStocks = url.pathname === '/stocks' || url.pathname.startsWith('/stocks/');
    const isTax = url.pathname === '/MarginalTax' || url.pathname.startsWith('/MarginalTax/');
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
        .catch(() => caches.match(shellKey).then((cached) => cached || caches.match(fallbackUrl)))
    );
    return;
  }

  // Hashed build assets (./assets/...): immutable cache-first with safe offline fallback
  if (url.pathname.includes('/assets/')) {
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
          .catch(() => caches.match(request));
      })
    );
    return;
  }

  // Unhashed static assets (manifest, icons, favicon): stale-while-revalidate so updates propagate cleanly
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
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
