// Bulamu's offline app shell. Pages are cached so the app opens without
// internet; records themselves live in IndexedDB (lib/local-first.ts).
//
// The site is a static export with trailing slashes: /dashboard redirects to
// /dashboard/. Browsers refuse a cached *redirect* when opening a page, so the
// shell lists the real (slashed) addresses and nothing redirected is stored.
// One cache per release (the page registers /sw.js?v=<build id>): a new
// release starts a fresh cache. Keep the preceding release too so pages that
// were already open can still load their matching scripts while offline.
const RELEASE = new URL(self.location.href).searchParams.get("v") || "dev";
const CACHE_NAME = `bulamu-shell-${RELEASE}`;
const APP_SHELL = [
  "/",
  "/auth/login/",
  "/dashboard/",
  "/patients/",
  "/patients/register/",
  "/patients/view/",
  "/appointments/",
  "/appointments/book/",
  "/consultations/",
  "/consultations/record/",
  "/lab/",
  "/nursing/",
  "/imaging/",
  "/results/",
  "/notes/",
  "/wards/",
  "/wards/admission/",
  "/referrals/",
  "/chw-visit/",
  "/inventory/",
  "/dispensing/",
  "/notifications/",
  "/sync-activity/",
  "/reports/",
  "/billing/",
  "/invoices/",
  "/finances/",
  "/super-admin/",
  "/super-admin/system/",
  "/super-admin/analytics/",
  "/super-admin/finances/",
  "/super-admin/demos/",
  "/help/",
  "/install/",
  "/offline/",
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];
const OFFLINE_PAGE = "/offline/";
// How long a page may take from the network before the saved copy is shown.
const SLOW_NETWORK_MS = 3000;
const NETWORK_TIMEOUT_MS = 30_000;
const ASSET_TIMEOUT_MS = 90_000;
let lastNetworkIssue = null;

async function networkFetch(input, init = {}) {
  const controller = new AbortController();
  const path = new URL(typeof input === 'string' ? input : input.url, self.location.origin).pathname;
  const timer = setTimeout(() => controller.abort(), path.startsWith('/_next/static/') ? ASSET_TIMEOUT_MS : NETWORK_TIMEOUT_MS);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    if (!response.ok || response.status === 204 || response.status === 205) return response;
    const body = await response.arrayBuffer();
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  }
  finally { clearTimeout(timer); }
}

let preloadSlots = 3;
const preloadWaiting = [];
async function preloadFetch(input, init) {
  if (preloadSlots > 0) preloadSlots--;
  else await new Promise((resolve) => preloadWaiting.push(resolve));
  try { return await networkFetch(input, init); }
  finally { const next = preloadWaiting.shift(); if (next) next(); else preloadSlots++; }
}

// Installing an update must leave connection capacity for the screen in use.
async function mapLimited(values, work, limit = 3) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (next < values.length) await work(values[next++]);
  }));
}

async function connectionFallback() {
  lastNetworkIssue = Date.now();
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) client.postMessage({ type: 'BULAMU_CONNECTION_FALLBACK' });
}

self.addEventListener('message', (event) => {
  if (event.data?.type === 'BULAMU_CONNECTION_STATUS' && lastNetworkIssue !== null && Date.now() - lastNetworkIssue < 120_000) {
    event.source?.postMessage({ type: 'BULAMU_CONNECTION_FALLBACK' });
  }
});

// A redirected response can't be used to open a page - store a clean copy.
async function storable(response) {
  if (!response || !response.ok) return null;
  if (!response.redirected) return response;
  const body = await response.blob();
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

async function put(cache, key, response) {
  const path = new URL(typeof key === 'string' ? key : key.url, self.location.origin).pathname;
  if (path.startsWith('/_next/static/') && !validAsset(response, path)) return;
  const clean = await storable(response);
  if (clean) await cache.put(key, clean);
}

function validAsset(response, path) {
  if (!response?.ok) return false;
  const type = response.headers.get('content-type') || '';
  if (path.endsWith('.js')) return /(?:java|ecma)script/i.test(type);
  if (path.endsWith('.css')) return /text\/css/i.test(type);
  return !/text\/html/i.test(type);
}

function validPageData(response) {
  return response?.ok && /^(text\/x-component|text\/plain|application\/octet-stream)/i.test(response.headers.get('content-type') || '');
}

function pageDataKey(url) {
  const key = new URL(url);
  key.searchParams.delete('_rsc');
  key.pathname = `/__bulamu-page-data${key.pathname}`;
  return key.href;
}

async function savedAsset(request, path) {
  const names = [CACHE_NAME, ...(await caches.keys()).filter((name) => name.startsWith('bulamu-shell-') && name !== CACHE_NAME).reverse()];
  for (const name of names) {
    const hit = await (await caches.open(name)).match(request);
    if (validAsset(hit, path)) return hit;
  }
  return null;
}

// The scripts and styles a page loads - and the fonts its stylesheets load -
// so a page never opened before still works offline and nothing is downloaded
// twice. Best effort: a miss here only means that page needs one online visit first.
const ASSET_PATTERN = /\/_next\/static\/[^"'\s)\\]+/g;
const assetDownloads = new Map();
async function cachePageAssets(cache, html) {
  const assets = new Set(html.match(ASSET_PATTERN) || []);
  await mapLimited([...assets], async (asset) => {
      if (validAsset(await cache.match(asset), asset)) return;
      if (assetDownloads.has(asset)) return assetDownloads.get(asset);
      const download = (async () => { try {
        const response = await preloadFetch(asset, { cache: 'reload' });
        if (asset.endsWith(".css") && response.ok) {
          const css = await response.clone().text();
          await cachePageAssets(cache, (css.match(ASSET_PATTERN) || []).join(" "));
        }
        await put(cache, asset, response);
      } catch {
        // Skipped - fetched and cached on first online use instead.
      } })();
      assetDownloads.set(asset, download);
      try { await download; } finally { assetDownloads.delete(asset); }
    });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await mapLimited(APP_SHELL, async (path) => {
          try {
            const response = await preloadFetch(path, { cache: "reload" });
            const clean = await storable(response);
            if (!clean) return;
            if ((clean.headers.get("content-type") || "").includes("text/html")) {
              await cachePageAssets(cache, await clean.clone().text());
              await cache.put(path, clean.clone());
              const dataPath = `${path}index.txt`;
              const data = await preloadFetch(dataPath, { cache: 'reload' });
              if (validPageData(data)) await cache.put(pageDataKey(new URL(dataPath, self.location.origin)), data);
            }
            await cache.put(path, clean);
          } catch {
            // One unreachable page must not stop the app installing.
          }
        });
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        const previous = keys.filter((key) => key.startsWith('bulamu-shell-') && key !== CACHE_NAME).slice(-1);
        return Promise.all(keys.filter((key) => key.startsWith('bulamu-shell-') && key !== CACHE_NAME && !previous.includes(key)).map((key) => caches.delete(key)));
      })
      .then(() => self.clients.claim())
  );
});

// /patients/view/?id=... is the same page as /patients/view/ - look the page
// up without its query, and with or without the trailing slash.
async function savedPage(url) {
  const path = url.pathname;
  const candidates = [url.href, path, path.endsWith("/") ? path : `${path}/`];
  const names = [CACHE_NAME, ...(await caches.keys()).filter((key) => key.startsWith('bulamu-shell-') && key !== CACHE_NAME).reverse()];
  for (const name of names) {
    const cache = await caches.open(name);
    for (const candidate of candidates) {
      const hit = await cache.match(candidate, { ignoreSearch: true });
      if (hit?.ok && (hit.headers.get('content-type') || '').includes('text/html')) return hit;
    }
  }
  return null;
}

async function cachedPage(url) {
  return (await savedPage(url)) || caches.match(OFFLINE_PAGE);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // The API is another origin and is never cached here.
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // Network first, so staff get the latest version when online - but on a slow
    // connection a page this device already has opens from it after a short
    // wait instead of leaving the screen blank; the fresh copy is still saved
    // for next time.
    event.respondWith(
      (async () => {
        const network = networkFetch(request).then((response) => {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => put(cache, url.pathname, copy)).catch(() => {}));
          return response;
        });
        event.waitUntil(network.then(() => {}, () => {}));
        let slowTimer;
        const slow = new Promise((resolve) => { slowTimer = setTimeout(resolve, SLOW_NETWORK_MS, null); });
        const first = await Promise.race([network.catch(() => null), slow]);
        clearTimeout(slowTimer);
        if (first?.ok) return first;
        const saved = await savedPage(url);
        if (saved) { event.waitUntil(connectionFallback(event)); return saved; }
        if (first) return first;
        try { return await network; }
        catch {
          event.waitUntil(connectionFallback(event));
          return (await cachedPage(url)) || new Response('Bulamu could not load this page. Your internet may be connected while the site is unavailable. Retry shortly; keep site data and saved work.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        }
      })()
    );
    return;
  }

  // Built files carry a fingerprint in their name and never change: once saved,
  // they are used as they are - no download again, which saves mobile data.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      savedAsset(request, url.pathname).then((cached) => cached || networkFetch(request).then((response) => {
        if (!validAsset(response, url.pathname)) throw new Error('The page asset is unavailable');
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => put(cache, request, copy)).catch(() => {});
        return response;
      }))
    );
    return;
  }

  // Which release is live - always asked of the site itself.
  if (url.pathname === "/version.json") return;

  // Page data fetched when moving between pages: it names the build files that
  // page needs, so it must come from the live release - from the network, with
  // the saved copy only when offline.
  if (url.searchParams.has("_rsc") || url.pathname.endsWith(".txt") || request.headers.get("RSC")) {
    event.respondWith(
      networkFetch(request)
        .then((response) => {
          if (!validPageData(response)) throw new Error('Page data is temporarily unavailable');
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => put(cache, pageDataKey(url), copy)).catch(() => {}));
          return response;
        })
        .catch(async () => {
          event.waitUntil(connectionFallback(event));
          const current = await caches.open(CACHE_NAME);
          const cached = await current.match(pageDataKey(url)) || await caches.match(request);
          return validPageData(cached) ? cached : Response.error();
        })
    );
    return;
  }

  // Everything else (icons, images): from the cache at once, refreshed in the background.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = networkFetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => put(cache, request, copy)).catch(() => {});
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
