/* Offline cache for Pornify (scope: this folder only). */
var CACHE = "rg-depornify-v11";
var FILES = ["./", "index.html", "manifest.json?v=5", "icon.svg?v=3", "icon-192.png?v=3", "icon-512.png?v=3", "icon-maskable-192.png?v=3", "icon-maskable-512.png?v=3", "../shared/rg-topbar.js?v=6", "../shared/fonts/heebo.css", "../shared/fonts/heebo-hebrew.woff2", "../shared/fonts/heebo-latin.woff2"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("rg-depornify-") === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
// Network first so updates show up; fall back to cache when offline.
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET") return;
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then(function (r) {
    var copy = r.clone();
    if (r.ok) caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    return r;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true }).then(function (m) {
      return m || (e.request.mode === "navigate" ? caches.match("./") : undefined);
    });
  }));
});
