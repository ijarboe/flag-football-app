// Minimal service worker for installability + basic offline shell
// Place this file at: public/sw.js
// It precaches the app shell and icons, and serves them cache-first.

const CACHE = "fft-cache-v1";
const PRECACHE_URLS = [
  "/",                     // app shell
  "/index.html",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.map((k) => (k === CACHE ? undefined : caches.delete(k))))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Navigation requests: try network, fall back to cached shell
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("/index.html"))
    );
    return;
  }

  // Icons & manifest: cache-first
  if (request.url.endsWith("/manifest.webmanifest") ||
      request.url.includes("/icons/")) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request))
    );
    return;
  }

  // Default: network-first, fallback to cache if available
  // Only cache GET requests
  if (request.method === 'GET') {
    event.respondWith(
      fetch(request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
        return res;
      }).catch(() => caches.match(request))
    );
  } else {
    // For non-GET requests, go straight to network
    event.respondWith(fetch(request));
  }
});
