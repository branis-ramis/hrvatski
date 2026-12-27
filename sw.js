var CACHE = "hrvatski-v19-1";
var SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./config.js",
  "./app.js",
  "./manifest.webmanifest",
  "./apple-touch-icon.png",
  "./icon-192.png",
  "./icon-512.png",
  "./robots.txt",
  "./content/month-01.json"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // Bypass the browser HTTP cache (GitHub Pages sends max-age=600),
      // otherwise a new version can precache the previous version's files.
      return cache.addAll(SHELL.map(function (url) {
        return new Request(url, { cache: "reload" });
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key !== CACHE) return caches.delete(key);
          return null;
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isContentRequest(url) {
  return url.pathname.indexOf("/content/") !== -1 && /\.json$/i.test(url.pathname);
}

function isConfigRequest(url) {
  return /\/config\.js$/i.test(url.pathname);
}

function isAudioRequest(url) {
  return url.pathname.indexOf("/audio/") !== -1 && /\.mp3$/i.test(url.pathname);
}

function networkFirst(request) {
  return fetch(request).then(function (response) {
    if (response && response.ok) {
      var copy = response.clone();
      caches.open(CACHE).then(function (cache) {
        cache.put(request, copy);
      });
    }
    return response;
  }).catch(function () {
    return caches.match(request).then(function (cached) {
      return cached || Response.error();
    });
  });
}

function cacheFirst(request) {
  return caches.match(request).then(function (cached) {
    if (cached) return cached;
    return fetch(request).then(function (response) {
      if (response && response.ok) {
        var copy = response.clone();
        caches.open(CACHE).then(function (cache) {
          cache.put(request, copy);
        });
      }
      return response;
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  var url;
  if (request.method !== "GET") return;
  url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isContentRequest(url) || isConfigRequest(url)) {
    event.respondWith(networkFirst(request));
    return;
  }
  if (isAudioRequest(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  event.respondWith(cacheFirst(request));
});

self.addEventListener("message", function (event) {
  var data = event.data || {};
  var urls;
  if (data.type !== "precache-audio" || !data.urls || !data.urls.length) return;
  urls = data.urls.slice(0, 80);
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return Promise.all(
        urls.map(function (url) {
          return cache.match(url).then(function (cached) {
            if (cached) return null;
            return fetch(url).then(function (response) {
              if (response && response.ok) return cache.put(url, response);
              return null;
            }).catch(function () {
              return null;
            });
          });
        })
      );
    })
  );
});
