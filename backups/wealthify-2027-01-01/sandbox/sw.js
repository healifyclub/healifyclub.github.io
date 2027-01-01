/* Offline cache for the Wealthify sandbox only (שפעלי sandbox).
   Cache name is rg-wealth-sbx-v8 so it does not share the live app cache (rg-wealth-v28).
   This worker deletes only older rg-wealth-sbx- caches. It never deletes rg-wealth-v* . */
var CACHE = "rg-wealth-sbx-v8";
var FILES = ["./", "index.html", "../shared/rg-account.js?v=1", "../shared/rg-topbar.js?v=7", "../shared/fonts/heebo.css", "../shared/rg-site.css", "../shared/fonts/heebo-hebrew.woff2", "../shared/fonts/heebo-latin.woff2", "../shared/fonts/heebo-latin-ext.woff2", "../shared/rg-bg.js", "manifest.json?v=1", "icon.svg?v=6", "icon-192.png?v=6", "icon-512.png?v=6"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("rg-wealth-sbx-") === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
// Network first so updates show up; fall back to cache when offline.
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then(function (r) {
    var copy = r.clone();
    if (r.ok && new URL(e.request.url).origin === self.location.origin) caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    return r;
  }).catch(function () { return caches.match(e.request, { ignoreSearch: true }); }));
});
