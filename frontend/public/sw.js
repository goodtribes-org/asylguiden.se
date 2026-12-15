/* Asylguiden service worker (#113): read pages you have opened without a connection.
 *
 * Hand-written on purpose, no library: the whole policy fits on one screen and can be
 * reviewed line by line, which matters more here than features. The rules:
 *
 * - NEVER cached: anything but same-origin GET; every /api/ route (chat, search,
 *   auth/session, progress, bookmarks, analytics …); Next's client-navigation (RSC)
 *   requests; any URL with a query string (search terms live there); and every page
 *   that is not on the content allowlist below — login, register, profile and
 *   "Mina vägar", bookmarks, chat and search are network-only.
 * - Content pages (guides, concepts, articles, categories, FAQ, a country's home,
 *   privacy): network first, the saved copy when the network fails. Their HTML is the
 *   same for every reader — no content page reads cookies or the session on the
 *   server (signed-in state comes from /api/ calls, which are never cached) — and a
 *   copy is stored only from a plain, non-redirected 200 HTML response. Bounded to
 *   MAX_PAGES, oldest dropped first.
 * - Build assets (/_next/static, content-hashed and immutable) and same-origin
 *   images: cache first, bounded.
 * - A page that needs the network shows the offline page in the reader's language.
 *
 * Versioning: the page registers /sw.js?v=<build>. A deploy changes <build>, which
 * installs this worker again; activation then deletes every cache whose name is not
 * in CURRENT_CACHES — the previous build's offline pages always, and everything when
 * SCHEMA changes. Saved pages and hashed assets are kept across deploys on purpose:
 * clearing them on every merge would empty a reader's offline guides several times a
 * week. Bump SCHEMA when a change to the rules here must clear them too.
 *
 * Kill switch: replace this file with one that deletes the caches and calls
 * self.registration.unregister(). See docs/accessibility-performance.md, "Offline reading".
 */

const SCHEMA = "v1";
const BUILD = new URL(self.location.href).searchParams.get("v") || "dev";

const PAGES = `ag-pages-${SCHEMA}`;
const STATIC = `ag-static-${SCHEMA}`;
const IMAGES = `ag-images-${SCHEMA}`;
const OFFLINE = `ag-offline-${SCHEMA}-${BUILD}`;
const CURRENT_CACHES = [PAGES, STATIC, IMAGES, OFFLINE];

const MAX_PAGES = 60;
const MAX_STATIC = 150;
const MAX_IMAGES = 40;
/** With a saved copy at hand, a navigation waits this long before showing it. */
const NETWORK_TIMEOUT_MS = 10000;

const LOCALES = ["sv", "en", "ar", "fa", "ti", "so", "uk"];
const DEFAULT_LOCALE = "sv";
const L = LOCALES.join("|");

/** Pages that may be stored: no account, chat or search pages, and never a query string. */
const CONTENT_PAGE = new RegExp(
  `^/(${L})/(?:[a-z]{2}(?:/(?:guides|concepts|articles|categories|faq)(?:/[^/]+)?)?|privacy)/?$`
);
/** A bare locale root redirects to a country by cookie; offline we pick a saved home instead. */
const LOCALE_ROOT = new RegExp(`^/(${L})/?$`);
const COUNTRY_HOME = new RegExp(`^/(${L})/[a-z]{2}/?$`);

const CACHED_AT = "x-ag-cached-at";
const TITLE = "x-ag-title";

/** When a navigation was answered from the cache: client id or URL → ISO date. */
const servedFromCache = new Map();

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith("ag-") && !CURRENT_CACHES.includes(n)).map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  );
});

function localeOf(pathname) {
  const first = pathname.split("/")[1];
  return LOCALES.includes(first) ? first : DEFAULT_LOCALE;
}

function offlineUrl(locale) {
  return `/${locale}/offline`;
}

function isRscRequest(request, url) {
  return (
    url.searchParams.has("_rsc") ||
    request.headers.get("RSC") === "1" ||
    request.headers.has("Next-Router-State-Tree") ||
    request.headers.has("Next-Router-Prefetch")
  );
}

function isCacheableContentUrl(url) {
  return url.origin === self.location.origin && url.search === "" && CONTENT_PAGE.test(url.pathname);
}

/**
 * Only a plain 200 HTML response may be stored. Cache-Control is deliberately not
 * consulted: Next.js sends `private, no-store` for every server-rendered page (guide
 * and concept pages included) whatever its content, so it says nothing here. What
 * keeps personal pages out is the allowlist above, and the rule that the pages on it
 * never read cookies or the session on the server — guarded by
 * src/lib/offline-cache.test.ts.
 */
function isStorablePage(response) {
  if (!response || response.status !== 200 || response.type !== "basic" || response.redirected) return false;
  return (response.headers.get("Content-Type") || "").includes("text/html");
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) {
    await cache.delete(keys[i]);
  }
}

/**
 * Store a copy of a content page with only what we need: no Set-Cookie, no Vary,
 * just the body, its type, when it was saved and the page title for the offline list.
 */
async function storePage(url, response) {
  const html = await response.text();
  // Most pages share one <title>, so the list uses the page's first heading.
  const match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || html.match(/<title[^>]*>([^<]*)<\/title>/i);
  const title = match
    ? match[1]
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;|&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 200)
    : "";
  const headers = new Headers({
    "Content-Type": response.headers.get("Content-Type") || "text/html; charset=utf-8",
    [CACHED_AT]: new Date().toISOString(),
    [TITLE]: encodeURIComponent(title),
  });
  const cache = await caches.open(PAGES);
  const key = url.origin + url.pathname.replace(/\/$/, "");
  await cache.delete(key);
  await cache.put(key, new Response(html, { status: 200, headers }));
  await trim(PAGES, MAX_PAGES);
  return html;
}

/**
 * Store the CSS, fonts and scripts a page's HTML points to, for pages whose assets
 * did not pass through this worker (the offline page, and the first page of a visit,
 * which loaded before the worker existed). Assets already in the cache are skipped;
 * the rest usually come from the browser's HTTP cache, not the network.
 */
async function cacheAssets(html) {
  const assets = new Set(
    [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"))
  );
  const staticCache = await caches.open(STATIC);
  await Promise.all(
    [...assets].map(async (path) => {
      if (await staticCache.match(path)) return;
      const res = await fetch(path).catch(() => null);
      if (res && res.ok) await staticCache.put(path, res);
    })
  );
  await trim(STATIC, MAX_STATIC);
}

async function savedPage(url) {
  const cache = await caches.open(PAGES);
  return cache.match(url.origin + url.pathname.replace(/\/$/, ""), { ignoreVary: true });
}

/** The newest saved country home for a locale, for /sv opened offline (the app's start_url). */
async function savedHomeFor(locale) {
  const cache = await caches.open(PAGES);
  const keys = await cache.keys();
  for (let i = keys.length - 1; i >= 0; i--) {
    const path = new URL(keys[i].url).pathname;
    if (COUNTRY_HOME.test(path) && localeOf(path) === locale) return cache.match(keys[i]);
  }
  return undefined;
}

async function offlinePage(locale) {
  const cache = await caches.open(OFFLINE);
  return (
    (await cache.match(offlineUrl(locale), { ignoreVary: true })) ||
    (await cache.match(offlineUrl(DEFAULT_LOCALE), { ignoreVary: true })) ||
    new Response(
      "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>Offline</title><p>Offline.</p>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    )
  );
}

/**
 * Cache the offline page for a locale together with the CSS, fonts and scripts its
 * HTML points to, so it shows styled — and its saved-pages list works — with no
 * connection at all. Once per locale and build.
 */
async function prepareOffline(locale) {
  if (!LOCALES.includes(locale)) return;
  const cache = await caches.open(OFFLINE);
  if (await cache.match(offlineUrl(locale), { ignoreVary: true })) return;
  const response = await fetch(offlineUrl(locale), { credentials: "omit", cache: "no-store" });
  if (!isStorablePage(response)) return;
  const html = await response.text();
  await cache.put(
    offlineUrl(locale),
    new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } })
  );
  await cacheAssets(html);
}

function timeout(ms) {
  return new Promise((resolve) => setTimeout(() => resolve(null), ms));
}

async function handleNavigation(event, url) {
  const locale = localeOf(url.pathname);
  const cacheable = isCacheableContentUrl(url);
  const saved = cacheable ? await savedPage(url) : undefined;

  let store = Promise.resolve();
  const network = fetch(event.request).then(
    (response) => {
      if (cacheable && isStorablePage(response)) {
        store = storePage(url, response.clone()).catch(() => {});
      }
      return response;
    },
    () => null
  );
  // Keep the worker alive until the copy is stored, even when the saved copy
  // was shown first because the network was slow.
  event.waitUntil(network.then(() => store));

  // Weak connection with a saved copy: do not leave the reader on a blank screen.
  // The network request keeps going and refreshes the copy for next time.
  const response = await (saved ? Promise.race([network, timeout(NETWORK_TIMEOUT_MS)]) : network);
  if (response) {
    servedFromCache.delete(url.href);
    return response;
  }

  const fallback =
    saved ||
    (LOCALE_ROOT.test(url.pathname) ? await savedHomeFor(locale) : undefined);
  if (fallback) {
    const key = event.resultingClientId || url.href;
    servedFromCache.set(key, fallback.headers.get(CACHED_AT));
    servedFromCache.set(url.href, fallback.headers.get(CACHED_AT));
    return fallback;
  }
  return offlinePage(locale);
}

async function cacheFirst(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    const copy = response.clone();
    cache.put(request, copy).then(() => trim(cacheName, max)).catch(() => {});
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (url.pathname === "/sw.js") return;
  if (isRscRequest(request, url)) return;
  if (request.headers.has("Range")) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(event, url));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request, STATIC, MAX_STATIC));
    return;
  }

  if (request.destination === "image" && url.search === "") {
    event.respondWith(cacheFirst(request, IMAGES, MAX_IMAGES));
    return;
  }
  // Everything else (including /_next/image?url=…): the browser's own handling.
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  const reply = (value) => event.ports && event.ports[0] && event.ports[0].postMessage(value);

  if (data.type === "prepare-offline") {
    event.waitUntil(prepareOffline(String(data.locale)).catch(() => {}));
    return;
  }

  // A page reached by client-side navigation — or the first page of a visit, loaded
  // before this worker was running — never went through a navigation request here,
  // so the page tells us its URL and we store its HTML and assets.
  if (data.type === "save-page") {
    let url;
    try {
      url = new URL(String(data.url), self.location.origin);
    } catch {
      return;
    }
    if (!isCacheableContentUrl(url)) return;
    event.waitUntil(
      fetch(url.href, { credentials: "omit" })
        .then((response) => (isStorablePage(response) ? storePage(url, response).then(cacheAssets) : undefined))
        .catch(() => {})
    );
    return;
  }

  if (data.type === "status") {
    const clientId = event.source && event.source.id;
    reply({
      cachedAt: servedFromCache.get(clientId) || servedFromCache.get(String(data.url)) || null,
    });
    return;
  }

  if (data.type === "list-pages") {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(PAGES);
        const keys = await cache.keys();
        const pages = [];
        for (const request of keys) {
          const path = new URL(request.url).pathname;
          if (localeOf(path) !== data.locale) continue;
          const response = await cache.match(request);
          pages.push({
            path,
            title: decodeURIComponent((response && response.headers.get(TITLE)) || "") || path,
            cachedAt: response ? response.headers.get(CACHED_AT) : null,
          });
        }
        reply({ pages: pages.reverse() });
      })()
    );
  }
});
