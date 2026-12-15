import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

/**
 * The service worker's privacy rules (#113): which pages it may store for
 * offline reading, and the promise those pages rest on — that none of them
 * reads cookies or the session on the server, so their HTML is the same for
 * every reader.
 */

const frontend = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

type SwExports = {
  isCacheableContentUrl: (url: URL) => boolean;
  isStorablePage: (response: unknown) => boolean;
};

function loadServiceWorker(): SwExports {
  const source = readFileSync(join(frontend, "public", "sw.js"), "utf8");
  const sandbox: Record<string, unknown> = {
    URL,
    Map,
    Headers,
    self: {
      location: { href: "https://example.test/sw.js?v=test", origin: "https://example.test" },
      addEventListener: () => {},
    },
  };
  vm.runInNewContext(`${source}\n;this.__exports = { isCacheableContentUrl, isStorablePage };`, sandbox);
  return sandbox.__exports as SwExports;
}

const sw = loadServiceWorker();
const url = (path: string) => new URL(path, "https://example.test");

test("content pages may be stored", () => {
  for (const path of [
    "/sv/se",
    "/ar/se/guides",
    "/sv/se/guides/ansoka-om-asyl",
    "/fa/se/concepts/lma-kort",
    "/en/se/articles/some-article",
    "/ti/se/categories",
    "/so/se/categories/boende",
    "/uk/se/faq",
    "/sv/privacy",
  ]) {
    assert.equal(sw.isCacheableContentUrl(url(path)), true, path);
  }
});

test("personal, chat, search and API routes are never stored", () => {
  for (const path of [
    "/api/chat",
    "/api/search?q=uppehållstillstånd",
    "/api/auth/session",
    "/api/auth/callback/credentials",
    "/api/progress?guide=abc",
    "/api/bookmarks",
    "/sv/login",
    "/sv/register",
    "/sv/profile",
    "/sv/profile/paths",
    "/sv/bookmarks",
    "/sv/se/chat",
    "/sv/se/search",
    "/sv/se/search?q=uppehållstillstånd",
    "/sv/se/guides?q=x",
    "/sv/se/guides/a/b",
    "/sv/offline",
    "/sv",
    "/xx/se/guides",
  ]) {
    assert.equal(sw.isCacheableContentUrl(url(path)), false, path);
  }
  assert.equal(sw.isCacheableContentUrl(new URL("https://other.test/sv/se/guides")), false);
});

test("only a plain 200 HTML response is stored", () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const ok = (status: number, headers: Record<string, string>, extra: object = {}) => ({
    status,
    type: "basic",
    redirected: false,
    headers: new Headers(headers),
    ...extra,
  });
  assert.equal(sw.isStorablePage(ok(200, html)), true);
  assert.equal(sw.isStorablePage(ok(404, html)), false);
  assert.equal(sw.isStorablePage(ok(200, { "Content-Type": "application/json" })), false);
  assert.equal(sw.isStorablePage(ok(200, html, { redirected: true })), false);
  assert.equal(sw.isStorablePage(ok(200, html, { type: "opaque" })), false);
});

/** Page files on the allowlist, plus the layouts they render in. */
const CONTENT_ENTRIES = [
  "src/app/layout.tsx",
  "src/app/[locale]/layout.tsx",
  "src/app/[locale]/privacy/page.tsx",
  "src/app/[locale]/[country]/layout.tsx",
  "src/app/[locale]/[country]/page.tsx",
  "src/app/[locale]/[country]/guides/page.tsx",
  "src/app/[locale]/[country]/guides/[slug]/page.tsx",
  "src/app/[locale]/[country]/concepts/page.tsx",
  "src/app/[locale]/[country]/concepts/[slug]/page.tsx",
  "src/app/[locale]/[country]/articles/[slug]/page.tsx",
  "src/app/[locale]/[country]/categories/page.tsx",
  "src/app/[locale]/[country]/categories/[slug]/page.tsx",
  "src/app/[locale]/[country]/faq/page.tsx",
];

const PERSONAL = [
  /from\s+["']@\/lib\/auth["']/,
  /from\s+["']next\/headers["']/,
  /from\s+["']next-auth["']/,
  /from\s+["']@\/lib\/saved-items["']/,
];

function resolveImport(spec: string): string | null {
  const base = join(frontend, "src", spec.slice(2));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

test("stored pages never read cookies or the session on the server", () => {
  const seen = new Set<string>();
  const queue = CONTENT_ENTRIES.map((f) => join(frontend, f));
  for (const f of queue) assert.ok(existsSync(f), `missing ${f}: update CONTENT_ENTRIES and public/sw.js together`);

  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const pattern of PERSONAL) {
      assert.doesNotMatch(source, pattern, `${file.slice(frontend.length + 1)} would make a stored page personal`);
    }
    for (const match of source.matchAll(/from\s+["'](@\/[^"']+)["']/g)) {
      const resolved = resolveImport(match[1]);
      if (resolved) queue.push(resolved);
    }
  }
});
