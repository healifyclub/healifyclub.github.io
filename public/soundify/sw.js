/* Offline cache for the Sound Mixer (scope: sounds/ only). */
var CACHE = "pub-sounds-v42";
var FILES = ["./", "index.html", "mix-sync.js", "../../shared/rg-topbar.js?v=6", "../../shared/fonts/heebo.css", "../../shared/rg-site.css", "../../shared/fonts/heebo-hebrew.woff2", "../../shared/fonts/heebo-latin.woff2", "../../shared/fonts/heebo-latin-ext.woff2", "../../shared/rg-bg.js", "synth.js", "manifest.json?v=8", "icon.svg", "save-icon.svg", "icon-192.png", "icon-512.png", "../pub-isolate.js", "../pub-boot.js", "../../launch/base-pay.js",
  "audio/ocean.mp3", "audio/river.mp3", "audio/waterfall.mp3", "audio/rain.mp3", "audio/thunder.mp3", "audio/crickets.mp3", "audio/fireplace.mp3", "audio/birds.mp3", "audio/jawharp.mp3", "audio/didgeridoo.mp3", "audio/flute.mp3", "audio/bansuri.mp3", "audio/clarinet.mp3",
  "audio/seagulls.mp3", "audio/dolphins.mp3", "audio/whales.mp3", "audio/bears.mp3", "audio/texas-wolves.mp3", "audio/cat-purr-soft.mp3", "audio/cat-purr-warm.mp3", "audio/cat-purr-deep.mp3", "audio/night-crickets.mp3", "audio/social-gathering.mp3", "audio/basso-priests.mp3",
  "mantras/he-m-1.mp3", "mantras/he-m-2.mp3", "mantras/he-m-3.mp3", "mantras/he-m-4.mp3", "mantras/he-f-1.mp3", "mantras/he-f-2.mp3", "mantras/he-f-3.mp3", "mantras/he-f-4.mp3", "mantras/en-m-1.mp3", "mantras/en-m-2.mp3", "mantras/en-m-3.mp3", "mantras/en-m-4.mp3", "mantras/en-f-1.mp3", "mantras/en-f-2.mp3", "mantras/en-f-3.mp3", "mantras/en-f-4.mp3"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("pub-sounds-") === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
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
