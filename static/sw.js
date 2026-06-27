const CACHE = "freemusic-v4";
const ASSETS = [
    "/home",
    "/static/css/style.css",
    "/static/js/main.js",
    "/static/js/audio.js",
];

self.addEventListener("install", function(e) {
    e.waitUntil(
        caches.open(CACHE).then(function(c) { return c.addAll(ASSETS).catch(function(){}); })
    );
    self.skipWaiting();
});

self.addEventListener("activate", function(e) {
    e.waitUntil(
        caches.keys().then(function(keys) {
            return Promise.all(keys.filter(function(k) { return k !== CACHE; }).map(function(k) { return caches.delete(k); }));
        })
    );
    self.clients.claim();
});

self.addEventListener("fetch", function(e) {
    if (e.request.method !== "GET") return;
    if (e.request.url.includes("/api/")) return;
    if (e.request.url.includes("/stream/")) return;
    e.respondWith(
        fetch(e.request).then(function(resp) {
            if (resp.ok && resp.status === 200 && e.request.url.startsWith("http")) {
                var clone = resp.clone();
                caches.open(CACHE).then(function(c) { c.put(e.request, clone); });
            }
            return resp;
        }).catch(function() {
            return caches.match(e.request);
        })
    );
});
