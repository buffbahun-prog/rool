const prefix = "rool-transfer-";
const cacheName = prefix + "__VERSION__";
const assets = __ASSETS__;

// Let existing tabs finish their transfers before a new version activates.
self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(assets.map(path => new Request(path, {cache: "reload"})))
  ));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Ignore a room query only when resolving the document, never store the URL.
  const home = request.mode === "navigate" &&
    ["/", "/index.html", "/file-transfer", "/file-transfer/"].includes(url.pathname);
  const key = home ? "/" : url.pathname;
  if (!home && (key === "/" || url.search || !assets.includes(key))) return;
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(key)) ?? fetch(request)
  ));
});
