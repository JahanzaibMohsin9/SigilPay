/**
 * Lets the app open and the till sign bills with no connection. vite.config.js fills in the file
 * list and a version that changes with it, and writes the result to dist/sw.js.
 */
const CACHE = "sigilpay-__VERSION__";
const FILES = __FILES__;

// A new version waits until every open page is closed, so a page never loses the files it started with.
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

async function fromNetwork(request, key) {
  const cache = await caches.open(CACHE);
  try {
    const answer = await fetch(request);
    if (answer.ok) await cache.put(key, answer.clone());
    return answer;
  } catch (err) {
    const saved = await caches.match(key);
    if (saved) return saved;
    throw err;
  }
}

/** Names under /assets/ change whenever the file does, so a saved copy is never out of date. */
async function fromCache(request) {
  // Looks in every version's files: a page from a new release can load before its worker takes over.
  const saved = await caches.match(request);
  if (saved) return saved;
  const cache = await caches.open(CACHE);
  const answer = await fetch(request);
  if (answer.ok) await cache.put(request, answer.clone());
  return answer;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (url.pathname.startsWith("/assets/")) event.respondWith(fromCache(request));
  // Claim links carry private codes, so every page view is stored under one plain address.
  else event.respondWith(fromNetwork(request, request.mode === "navigate" ? "/index.html" : request));
});
