// Today Hub service worker — caches the app shell so it opens instantly
// and works offline. All user data lives in localStorage, not here.
const CACHE = "today-hub-shell-v119";
const SHELL = ["./", "./index.html", "./style.css?v=119", "./app.js?v=119", "./meal-images.js?v=119", "./manifest.webmanifest", "./icons/icon-180.png", "./icons/icon-192.png", "./icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// v119: the JSON feeds are fetched as e.g. "inbox.json?ts=<now>" to skip
// the HTTP cache. Caching each of those URLs meant a new cache entry on
// every poll (inbox runs every 45s), so the cache grew without limit and
// the offline fallback never matched. Feeds are now stored under their
// plain path, so there is 1 entry per feed and offline shows the last copy.
function cacheKeyFor(request) {
  const url = new URL(request.url);
  if (url.origin === location.origin && url.pathname.endsWith(".json")) return url.origin + url.pathname;
  return request;
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  // Page loads: network first so new versions show up immediately,
  // falling back to the cached shell when offline.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put("./index.html", copy));
        return res;
      }).catch(() => caches.match("./index.html"))
    );
    return;
  }
  // Other shell assets and feeds: network first, cache fallback, keep cache fresh.
  const key = cacheKeyFor(event.request);
  event.respondWith(
    fetch(event.request).then((res) => {
      if (res.ok && new URL(event.request.url).origin === location.origin) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(key, copy));
      }
      return res;
    }).catch(() => caches.match(key))
  );
});
