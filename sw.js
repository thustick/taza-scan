/* Taza Scan service worker — this is what makes "no Wi-Fi" work.
 *
 * Strategy:
 *  - Precache on install (and repair on activate / on page request): the whole
 *    app shell, the bundled KZ snapshot, both CDN libraries, and ALL Tesseract
 *    runtime assets (worker JS, core WASM, rus/eng traineddata). ~25 MB total,
 *    downloaded once.
 *  - Every asset fetch is cache-first forever after.
 *  - ONLY live Open Food Facts API calls are network-first with no fallback —
 *    js/api.js already degrades gracefully when they fail.
 *
 * Bump CACHE_VERSION to invalidate after changing any asset (including
 * data/kz-products.json refreshes).
 */

const CACHE_VERSION = 'v1';
const CACHE_NAME = `taza-scan-${CACHE_VERSION}`;

const LOCAL_ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/scanner.js',
  './js/api.js',
  './js/score.js',
  './js/ocr.js',
  './js/additives.js',
  './js/storage.js',
  './data/kz-products.json',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

// Exact pinned URLs — MUST stay in sync with index.html <script> tags and
// TESSERACT_ASSETS in js/ocr.js.
const CDN_ASSETS = [
  'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core-simd.wasm.js',
  'https://tessdata.projectnaptha.com/4.0.0/rus.traineddata.gz',
  'https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz',
];

const PRECACHE_URLS = [
  ...LOCAL_ASSETS.map((u) => new URL(u, self.location).href),
  ...CDN_ASSETS,
];

/* Fetch every missing precache entry individually, so one failure (e.g. a
 * 10 MB traineddata download dropping) never aborts the whole install.
 * Missing entries are retried on activate and on every CHECK_PRECACHE ping
 * from the page. Returns {total, missing}. */
async function precacheMissing() {
  const cache = await caches.open(CACHE_NAME);
  const missing = [];
  for (const url of PRECACHE_URLS) {
    if (!(await cache.match(url, { ignoreVary: true }))) missing.push(url);
  }
  let fetched = 0;
  await Promise.all(
    missing.map(async (url) => {
      try {
        // CORS mode keeps CDN responses non-opaque (unpkg/jsdelivr/naptha all
        // send CORS headers) so cached copies are usable by any request mode.
        const mode = url.startsWith(self.location.origin) ? 'same-origin' : 'cors';
        const resp = await fetch(url, { mode, cache: 'no-cache' });
        if (resp && resp.ok) {
          await cache.put(url, resp);
          fetched += 1;
          // Incremental progress for the first-run banner (approximate).
          const left = missing.length - fetched;
          if (left > 0) {
            broadcastStatus({ total: PRECACHE_URLS.length, missing: left });
          }
        }
      } catch {
        /* left missing; retried later */
      }
    })
  );
  let still = 0;
  for (const url of PRECACHE_URLS) {
    if (!(await cache.match(url, { ignoreVary: true }))) still += 1;
  }
  return { total: PRECACHE_URLS.length, missing: still };
}

async function broadcastStatus(status) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({ type: 'PRECACHE_STATUS', done: status.missing === 0, ...status });
  }
}

async function precacheAndReport() {
  const status = await precacheMissing();
  await broadcastStatus(status);
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(precacheAndReport());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('taza-scan-') && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
      await precacheAndReport(); // retry anything install failed to fetch
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CHECK_PRECACHE') {
    event.waitUntil(precacheAndReport());
  }
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const hit = await cache.match(request, { ignoreVary: true });
  if (hit) return hit;
  try {
    const resp = await fetch(request);
    // Runtime-cache successful extras (e.g. product photos) so history views
    // keep working offline. Opaque responses are cached as-is.
    if (resp && (resp.ok || resp.type === 'opaque')) {
      cache.put(request, resp.clone()).catch(() => {});
    }
    return resp;
  } catch (err) {
    if (request.mode === 'navigate') {
      const shell = await cache.match(new URL('./index.html', self.location).href);
      if (shell) return shell;
    }
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;

  // Live OFF API: network-first with no fallback. api.js degrades gracefully.
  if (url.hostname === 'world.openfoodfacts.org') {
    event.respondWith(fetch(request));
    return;
  }

  event.respondWith(cacheFirst(request));
});
