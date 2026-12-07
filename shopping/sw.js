/* Offline support: serve the app from cache, refresh it in the background. */
var CACHE = 'kniyot-v2';
var ASSETS = [
  './',
  './index.html',
  './style.css?v=2',
  './parser.js?v=2',
  './firebase-config.js?v=2',
  './sync.js?v=2',
  './app.js?v=2',
  './firebase.js?v=2',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(function (cache) {
      return cache.match(req).then(function (cached) {
        var network = fetch(req).then(function (res) {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        }).catch(function () {
          return cached || (req.mode === 'navigate' ? cache.match('./index.html') : undefined);
        });
        return cached || network;
      });
    })
  );
});
