/*
 * Offline support.
 * Pages: network first (so a new version shows up right away), falling back to the
 * saved copy when there is no connection or it is too slow.
 * Other files: their URLs carry a version (?v=), so the saved copy is used when present.
 */
var CACHE = 'kniyot-v5';
var ASSETS = [
  './',
  './index.html',
  './style.css?v=4',
  './parser.js?v=5',
  './firebase-config.js?v=4',
  './sync.js?v=4',
  './app.js?v=4',
  './firebase.js?v=4',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // cache: 'reload' skips the browser's HTTP cache, so we never save an outdated file.
    return c.addAll(ASSETS.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function fromCache(req) {
  return caches.open(CACHE).then(function (c) {
    return c.match(req, { ignoreSearch: true }).then(function (r) {
      return r || c.match('./index.html') || c.match('./');
    });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    var network = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put('./index.html', copy); });
      }
      return res;
    });
    var slow = new Promise(function (resolve) { setTimeout(resolve, 4000); });
    e.respondWith(
      Promise.race([network.catch(function () { return null; }), slow]).then(function (res) {
        if (res && res.ok) return res;
        return fromCache(req).then(function (cached) { return cached || network; });
      })
    );
    return;
  }

  e.respondWith(
    caches.open(CACHE).then(function (cache) {
      return cache.match(req).then(function (cached) {
        if (cached) return cached;
        return fetch(req).then(function (res) {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        });
      });
    })
  );
});
