const CACHE_NAME = "suru-takip-pwa-v5";
const APP_SHELL = [
  "/",
  "/static/css/app.css",
  "/static/js/demo_backend.js",
  "/static/js/pasture_3d.js",
  "/static/js/slingshot_audio.js",
  "/static/js/slingshot_levels.js",
  "/static/js/slingshot_game.js",
  "/static/js/api.js",
  "/static/js/image_utils.js",
  "/static/js/qr_scanner.js",
  "/static/js/charts.js",
  "/static/js/app.js",
  "/static/manifest.json",
  "/static/icons/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  // Ağ öncelikli (Network-First): güncel sürüm hemen yüklenir, çevrimdışıysa önbellekten döner
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, clone));
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});
