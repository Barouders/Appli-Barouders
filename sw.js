/* Barouders & Co – Service Worker
   Met en cache l'appli, Leaflet et les tuiles consultées pour un lancement instantané en mode avion.
   À chaque modification de index.html : changer VERSION. */
"use strict";

var VERSION = "v2";
var SHELL = "bc-shell-" + VERSION;
var TILES = "bc-tiles-v1";
var MAX_TILES = 3000;

var LEAFLET_CSS = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css";
var LEAFLET_JS = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js";
var LOCAL = ["./", "./index.html", "./manifest.json"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(SHELL).then(function (c) {
      var locals = LOCAL.map(function (u) { return c.add(new Request(u, { cache: "reload" })); });
      // Leaflet est requis : si un des deux échoue, l'installation échoue et se retente plus tard.
      var libs = [LEAFLET_CSS, LEAFLET_JS].map(function (u) { return c.add(new Request(u, { mode: "cors", credentials: "omit" })); });
      return Promise.all(locals.concat(libs));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf("bc-shell-") === 0 && k !== SHELL; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function trimTiles() {
  return caches.open(TILES).then(function (c) {
    return c.keys().then(function (ks) {
      var extra = ks.length - MAX_TILES;
      if (extra <= 0) return;
      return Promise.all(ks.slice(0, extra + 200).map(function (k) { return c.delete(k); }));
    });
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);

  // 1. Page : réseau d'abord (3 s), sinon la copie en cache → s'ouvre en mode avion
  if (req.mode === "navigate") {
    e.respondWith(
      new Promise(function (resolve) {
        var done = false;
        var t = setTimeout(function () { fallback(); }, 3000);
        function fallback() {
          if (done) return; done = true; clearTimeout(t);
          caches.match("./index.html", { ignoreSearch: true }).then(function (r) {
            resolve(r || new Response("Hors ligne : ouvrez l'application une fois avec du réseau.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }));
          });
        }
        fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then(function (r) {
          if (done) return; done = true; clearTimeout(t);
          if (r && r.ok && url.origin === location.origin) {
            var copy = r.clone();
            caches.open(SHELL).then(function (c) { c.put("./index.html", copy); });
          }
          resolve(r);
        }).catch(fallback);
      })
    );
    return;
  }

  // 2. Tuiles OpenStreetMap : cache d'abord, sinon réseau puis mise en cache
  if (/(^|\.)tile\.openstreetmap\.org$/.test(url.hostname)) {
    e.respondWith(
      caches.open(TILES).then(function (c) {
        return c.match(req).then(function (hit) {
          if (hit) return hit;
          return fetch(req).then(function (r) {
            if (r && (r.ok || r.type === "opaque")) { c.put(req, r.clone()).then(trimTiles); }
            return r;
          }).catch(function () {
            return new Response(Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), function (ch) { return ch.charCodeAt(0); }), { status: 200, headers: { "Content-Type": "image/png", "X-BC-Offline": "1" } });
          });
        });
      })
    );
    return;
  }

  // 3. Fichiers de l'appli et Leaflet : cache d'abord, puis réseau
  var isLeaflet = req.url === LEAFLET_CSS || req.url === LEAFLET_JS || url.hostname === "cdnjs.cloudflare.com";
  if (url.origin === location.origin || isLeaflet) {
    e.respondWith(
      caches.match(req, { ignoreSearch: url.origin === location.origin }).then(function (hit) {
        if (hit) {
          // met à jour en arrière-plan quand le réseau est là
          fetch(req).then(function (r) { if (r && r.ok) caches.open(SHELL).then(function (c) { c.put(req, r); }); }).catch(function () {});
          return hit;
        }
        return fetch(req).then(function (r) {
          if (r && r.ok) { var copy = r.clone(); caches.open(SHELL).then(function (c) { c.put(req, copy); }); }
          return r;
        });
      })
    );
  }
  // Overpass et Open-Meteo : pas interceptés ; l'appli garde leurs données dans IndexedDB.
});
