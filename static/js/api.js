/**
 * REST API istemcisi ve IndexedDB + localStorage çevrimdışı önbellek katmanı.
 */
const CacheStore = (() => {
  const DB_NAME = "suru_takip_offline_db";
  const STORE_NAME = "kv_cache";
  const LS_PREFIX = "suru_cache_";

  function openDB() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }

  async function set(key, value) {
    try {
      localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
    } catch (_) {
      // localStorage kotası dolarsa yalnızca IndexedDB'ye yaz
    }
    const db = await openDB();
    if (!db) return;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function get(key) {
    const db = await openDB();
    if (db) {
      const val = await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      });
      if (val !== null) return val;
    }
    try {
      const raw = localStorage.getItem(LS_PREFIX + key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  return { set, get };
})();

function isStaticMode() {
  const meta = document.querySelector('meta[name="app-mode"]');
  return (
    (meta && meta.content === "static") ||
    window.location.hostname.endsWith("github.io") ||
    window.location.protocol === "file:"
  );
}

async function apiRequest(url, options = {}, cacheKey = null) {
  if (isStaticMode() && typeof StaticBackend !== "undefined") {
    const data = await StaticBackend.handleRequest(url, options);
    return { data, fromCache: false };
  }

  const isGet = !options.method || options.method.toUpperCase() === "GET";
  try {
    const response = await fetch(url, options);
    const contentType = response.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const err = new Error(data?.error || data?.message || "İşlem başarısız oldu.");
      err.status = response.status;
      err.data = data;
      throw err;
    }
    if (isGet && cacheKey) {
      await CacheStore.set(cacheKey, data);
    }
    return { data, fromCache: false };
  } catch (err) {
    if (isGet && cacheKey && !err.status) {
      const cached = await CacheStore.get(cacheKey);
      if (cached !== null) {
        return { data: cached, fromCache: true };
      }
    }
    throw err;
  }
}
