// sheinmart service worker — makes the store installable as an app
// and lets the app shell open offline. Store data is never cached:
// every API call (/actions) always goes to the network, and pages are
// network-first so prices and stock are always fresh.
const CACHE = "sheinmart-v4";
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

// Order notifications: real Web Push (once server VAPID keys are set)
// lands here even when the app is fully closed; local notifications
// raised by the page use the same click behaviour.
self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = {}; }
  // Lock-screen safe: short title/body so nothing important is cut
  // off on narrow phones; order number/amount sit early in the body.
  const clip = (v, n) => { const t = String(v || "").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
  const title = clip(data.title || "New order received", 32);
  const opts = {
    body: clip(data.body || "A new order has arrived.", 90),
    icon: "/icon-512.png",
    badge: "/favicon.png",
    tag: data.tag || "sheinmart-order",
    renotify: true,
    requireInteraction: false,
    silent: false,
    vibrate: [120, 60, 120],
    timestamp: Date.now(),
    data: { url: data.url || "/?seller=orders" },
  };
  // Action buttons only where the platform supports them (Android
  // Chrome does; desktop/iOS ignore or reject unknown options).
  try {
    if (self.Notification && Notification.maxActions > 0) {
      opts.actions = [{ action: "view-order", title: "View order" }];
    }
  } catch { /* actions are optional */ }
  e.waitUntil(self.registration.showNotification(title, opts).catch(() => {
    delete opts.actions;
    return self.registration.showNotification(title, opts);
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
      for (const c of list) {
        if ("focus" in c) {
          if ("navigate" in c) { try { await c.navigate(url); } catch { /* keep current page */ } }
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
