/* Keeps the app's own files available offline. Never touches Suunto requests or sign-in links. */
const SHELL = "u-dashboard-shell-1", FILES = ["./", "analysis.js", "suunto.js", "app.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(k => Promise.all(k.filter(n => n.startsWith("u-dashboard-shell-") && n !== SHELL).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.search) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(SHELL).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(async () => (await caches.match(e.request, { cacheName: SHELL })) || Response.error()));
});
