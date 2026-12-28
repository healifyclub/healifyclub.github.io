/* Offline cache for private Listify (my/ideas/). Scope: my/ideas/ only.
   Does not delete caches used by other apps. Personal data is not stored here.
   The cache name lives in version.js. */
importScripts("version.js?v=23");
var CACHE = RG_MYIDEAS_CACHE;
var FILES = ["./", "index.html", "common.css", "common.js?v=3", "version.js?v=23", "rg-sync-status.js?v=10", "restore.js?v=2", "attachments.js?v=5", "app.js?v=73", "rg-bg.js?v=1", "manifest.json?v=60", "icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-192.png?v=56", "icon-maskable-512.png?v=56",
  "../../shared/rg-install.js?v=2", "../../shared/rg-topbar.js?v=6", "../../shared/fonts/heebo.css", "../../shared/rg-site.css", "../../shared/fonts/heebo-hebrew.woff2", "../../shared/fonts/heebo-latin.woff2", "../../shared/fonts/heebo-latin-ext.woff2", "../pub-isolate.js", "../pub-boot.js", "../../launch/base-pay.js"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("pub-myideas-") === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
function net(req) {
  var path = new URL(req.url).pathname;
  var fresh = req.mode === "navigate" || /\/$/.test(path) || /\.html$/i.test(path) || /\.js$/i.test(path);
  return fresh ? fetch(req, { cache: "no-cache" }) : fetch(req);
}
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET") return;
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(net(e.request).then(function (r) {
    var copy = r.clone();
    if (r.ok) caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    return r;
  }).catch(function () {
    var exact = caches.match(e.request);
    var versioned = new URL(e.request.url).search;
    return exact.then(function (m) {
      if (m || versioned) return m || (e.request.mode === "navigate" ? caches.match("./") : m);
      return caches.match(e.request, { ignoreSearch: true }).then(function (hit) { return hit || (e.request.mode === "navigate" ? caches.match("./") : hit); });
    });
  }));
});
