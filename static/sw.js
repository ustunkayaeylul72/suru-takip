const CACHE_NAME = "suru-takip-pwa-v10";
const APP_SHELL = [
  "/",
  "/static/css/app.css?v=10",
  "/static/js/whatsapp_bot_static.js?v=10",
  "/static/js/demo_backend.js?v=10",
  "/static/js/pasture_3d.js?v=10",
  "/static/js/slingshot_audio.js?v=10",
  "/static/js/slingshot_levels.js?v=10",
  "/static/js/slingshot_game.js?v=10",
  "/static/js/api.js?v=10",
  "/static/js/image_utils.js?v=10",
  "/static/js/qr_scanner.js?v=10",
  "/static/js/charts.js?v=10",
  "/static/js/app.js?v=10",
  "/static/manifest.json",
  "/static/icons/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL.map((url) =>
          fetch(url, { cache: "no-cache" })
            .then((res) => (res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        )
      )
    )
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

  const url = new URL(request.url);
  const fetchOpts = url.origin === self.location.origin ? { cache: "no-cache" } : {};

  // Ağ öncelikli (Network-First): güncel sürüm HTTP önbelleğine takılmadan hemen yüklenir
  event.respondWith(
    fetch(request, fetchOpts)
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
