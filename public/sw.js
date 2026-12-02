// sheinmart service worker — makes the store installable as an app
// and lets the app shell open offline. Store data is never cached:
// every API call (/actions) always goes to the network, and pages are
// network-first so prices and stock are always fresh.
const CACHE = "sheinmart-v1";
const SHELL = ["/", "/manifest.json", "/favicon.png", "/icon-512.png", "/apple-touch-icon.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.pathname === "/actions") return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match("/"))));
    return;
  }
  e.respondWith(caches.match(e.request).then((cached) => cached || fetch(e.request).then((r) => { if (r.ok && url.origin === self.location.origin) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })));
});
