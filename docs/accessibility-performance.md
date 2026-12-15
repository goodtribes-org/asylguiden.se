# Accessibility and low-bandwidth performance (#40)

The audience often has an older phone, expensive or weak mobile data, and reads
in a script that is not the web's default. This file is the running record for
issue #40: what "works without JavaScript" means per surface, the targets the
site is measured against, what has been measured, and what is still open.

Targets are set here **before** anyone measures against them, so a result can
actually fail.

## Works without JavaScript — per surface

"Every page must work without JS" is a criterion nobody can meet; the chat
cannot. The requirement is per surface instead.

| Surface | Without JS | Status |
|---|---|---|
| Articles, guides (journey map), concepts, glossary, categories, FAQ | Must be fully readable | Server-rendered. FAQ uses `<details>`. Guide steps are an `<ol>`. |
| Search results page (`/search?q=`) | Must work | Server-rendered. The search box is a plain `GET` form to that page, so submitting works without JS. |
| Site navigation on mobile | Must work | Mobile menu is a native `<details>` disclosure. |
| Emergency banner | Must show | Server-rendered; only dismissing needs JS. |
| Search-as-you-type dropdown | Enhancement | Needs JS. Without it, Enter goes to the results page. |
| Concept tooltips (#32) | Enhancement | The term reads as normal text. The short definition and its link need JS. The concept page and glossary have the same content. |
| Language / country switcher | Enhancement | Needs JS. The locale and country are in the URL, so a URL can be changed by hand. See the open items. |
| Login, register, bookmarks | Exempt | NextAuth's credentials flow runs on the client. |
| Chat (#28) | Exempt | Streaming answers need JS. Without JS the page says so and points to guides and search. |

## Targets

These are the targets for simulated "Slow 3G" (Lighthouse mobile preset:
1.6 Mbit/s, 150 ms RTT, 4× CPU slowdown) and for a real low-end Android phone.
Report each target **per locale**: at least `sv`, `ar` and `ti`. Arabic and
Ethiopic fonts make LCP worse than in Swedish, and one combined number hides
that difference.

| Metric | Target |
|---|---|
| LCP | ≤ 2.5 s (Good), never > 4.0 s |
| INP | ≤ 200 ms |
| CLS | ≤ 0.1 |
| TTFB | ≤ 800 ms |
| JS on a content page (gzip, first load) | ≤ 200 KiB, falling |
| Web fonts downloaded by a Swedish page | Latin only |

## Measured so far

These numbers come from the production build output (`next build`, Next 16.1.6,
Turbopack), counting the `<script>` tags in the prerendered HTML. They are not
yet from a real 3G run.

| Page | Scripts | JS raw | JS gzip |
|---|---|---|---|
| `/sv/se` (home) | 12 | 637 KiB | 195 KiB |
| `/sv/se/categories`, `/sv/se/guides` | 11 | 623 KiB | 190 KiB |
| `/sv/login` | 13 | 921 KiB | 263 KiB |

**Fonts.** Before #40, every page preloaded the Arabic (162 KiB) and Ethiopic
(193 KiB) font files, whatever its language. That was about 355 KiB on the
critical path of a Swedish page. Now only Inter's Latin subset is preloaded.
Arabic and Ethiopic are still declared on every page, but with a
`unicode-range`, so a browser downloads them only when that script is on the
page. All three fonts use `display: swap`, so text shows in a system font while
a web font loads and is never invisible.

## Fixed in #40

- **"Search unavailable" is no longer shown as "no results"**, on either the
  results page or the dropdown. To this audience, "0 hits" says the information
  does not exist.
- The search box is a `role="search"` `GET` form with a real label. A polite
  live region announces the result count, "searching…", "no results" or
  "unavailable". It is never assertive.
- A skip link goes to `#main-content` on every page (WCAG 2.4.1).
- Form errors are linked to their field with `aria-invalid` and
  `aria-describedby`. The login and register error banner sits inside an
  always-mounted `role="alert"`.
- Language switcher: each language name has its own `lang` (and `dir`), so a
  screen reader reads "العربية" with an Arabic voice. Language and country
  buttons keep their visible name in the accessible name (WCAG 2.5.3), have
  `aria-expanded` and `aria-current`, and close on Escape.
- The mobile menu button has a localized name instead of a hard-coded English
  "Toggle menu". It is a native disclosure and works without JS.
- Low-contrast text has been raised to at least 4.5:1: `text-gray-400` became
  `gray-600` on the search and bookmarks pages, and the search icons became
  `gray-500` (3:1 for non-text).
- Decorative icons are `aria-hidden`. The card hover zoom is limited to
  `motion-safe`.
- Search filters and pagination are `<nav>`s with `aria-current`.
- `npm run lint --workspace=frontend` is clean (acceptance criterion 5). This
  includes a pre-existing `set-state-in-effect` error in `useSearch`.

## Offline reading (#113)

The site is an installable PWA, and pages a reader has opened can be read again
without a connection. The policy is all in `frontend/public/sw.js`, a
hand-written service worker of about 350 lines (no library), so it can be
reviewed in one sitting. Decision and rejected alternatives: beslutslogg 31.

| What | How it is handled |
|---|---|
| Guides, concepts, articles, categories, FAQ, a country's home page, privacy | Network first. The saved copy is used if the network fails, or after 10 s on a weak connection. Up to 60 pages, oldest dropped first. |
| `/_next/static` (JS, CSS, fonts) and same-origin images | Cache first. They are content-hashed, so they never go stale. Up to 150 assets and 40 images. |
| Every `/api/` route: chat, search, auth/session, progress, bookmarks, analytics … | **Never cached.** The worker does not touch them. |
| Login, register, profile, "Mina vägar", bookmarks, chat, search, any URL with a query string, POST and every other non-GET request, Next's client-navigation (RSC) requests | **Never cached.** Network only. If the network fails, the offline page is shown. |
| The offline page `/<locale>/offline` | Kept once per locale the reader has used, with its CSS and scripts. It is cleared on every deploy. |

- **Why the stored pages are not personal.** No page on the allowlist reads cookies
  or the session on the server. Signed-in state (progress checklist, bookmark
  button) comes from `/api/` calls, which are never cached. A copy is stored
  without its response headers. `src/lib/offline-cache.test.ts` fails the build if
  a page on the allowlist (or anything it imports) starts importing `@/lib/auth`,
  `next-auth`, `next/headers` or `@/lib/saved-items`. If that ever has to change,
  take the page off the allowlist in `sw.js` first.
- **"Mina vägar" is not offline.** The plan assumed the checklist was stored on the
  device. It is not: it is server-side (`StepProgress`, #33), for signed-in users
  only. It is personal, so it is never cached. Offline, the checklist on a saved
  guide does not render, so the guide reads as it does for a signed-out reader.
  `/profile/paths` shows the offline page.
- **Notice.** When the worker answers from its cache, the page shows "Offline – du
  ser en sparad version från <datum>" in a polite status region.
- **Chat and login offline.** Opened offline, they show the offline page in the
  reader's language. If the connection drops on an open page, the chat already
  says "could not reach the server" (`chat.errors.network`). Login and register
  now say "you are offline" instead of "wrong e-mail or password" or nothing.
- **Cost on the critical path.** Registration waits for the `load` event and runs
  only in production builds. The page-side code (`OfflineSupport`) is about 1 KiB
  gzip in the shared layout chunk. `sw.js` itself is about 5 KiB gzip, downloaded
  after load. Pages reached by client-side navigation, and the first page of a
  visit, are fetched once more as HTML so they can be stored. That is skipped
  when the browser's "save data" mode is on.
- **Deploys.** The page registers `/sw.js?v=<build>`, where `<build>` is fixed
  at `next build` (`SW_VERSION`, or the build time). A new build installs the
  worker again, and it deletes the previous build's caches. Saved pages and hashed
  assets are kept across deploys on purpose: otherwise every merge would empty a
  reader's offline guides. To clear those too, bump `SCHEMA` in `sw.js`.
- **Kill switch.** If the worker misbehaves in production, replace `sw.js` with
  one that deletes every `ag-*` cache and calls `self.registration.unregister()`.
  Remove the registration in `OfflineSupport`, then deploy. Browsers check
  `/sw.js` for updates on navigation, and the new build version forces that.
- **Manifest.** `/<locale>/manifest.webmanifest`, one per locale. Each has its
  `lang`, its `dir` (`rtl` for ar and fa), the site name in that language, and
  `start_url` `/<locale>`. Opened offline, the start URL shows the newest saved
  home page for that language. The icons in `public/icons/` are a plain
  placeholder (white "A" on the primary blue) until there is a logo.

Still open: a Lighthouse run against a deployed build. Lighthouse 12 dropped
the PWA category, so "installable" is now checked in Chrome DevTools →
Application → Manifest.

## Checked and already right

- RTL: no physical direction classes. `<html lang dir>` is set per locale, and
  the journey map and tooltips use logical properties.
- Concept tooltips are disclosures. They open on focus or click, close on
  Escape and return focus. The definition is wired with `aria-describedby`.
- The journey map is an `<ol>` with a heading per step. Step warnings use
  `role="note"`, an icon and a label, so they never rely on colour alone.
- Search status badges and the emergency banner carry text, not only colour.

## Open items

None of these is fixed here. Each needs an owner before it counts as
"documented".

| # | Item | Why not here | Owner |
|---|---|---|---|
| 1 | Real measurements on simulated 3G and on a low-end phone, per locale, against the targets above | Needs a running stack with content, and a device. | _unassigned_ |
| 2 | Screen-reader test in `sv`, `ar` and `fa` (NVDA/TalkBack/VoiceOver) by someone who uses one daily | Needs a person, not code. | _unassigned_ |
| 3 | Automated axe/Lighthouse run in CI as a floor | Needs a `.github/workflows` change, which is out of scope for autonomous work. | ops |
| 4 | Strapi image URLs use the cluster-internal `NEXT_PUBLIC_STRAPI_URL`, which matches no `remotePatterns` entry, so `next/image` cannot optimize them | Owned by #5. Hostnames are off-limits here. Verify image sizes and formats after #5. | #5 |
| 5 | Cache headers for `/_next/static` and fonts at the ingress or CDN | Infrastructure. | ops |
| 6 | Zod validation messages on login and register are English defaults, not localized | Separate i18n change. | _unassigned_ |
| 7 | JS payload: `Header`, `ContentBlocks` (Strapi `BlocksRenderer`) and the switchers are client components on every page. Making the header shell a server component, with only the menus as client islands, is the next large saving. | A bigger refactor than this issue. | _unassigned_ |
| 8 | Language and country switchers could be lists of links (`<a href>`), so they work without JS | Would change the switchers' behaviour, including the country cookie. | _unassigned_ |
| 9 | The PII warning (#36) still needs its audit when it lands: an announced PII warning. The chat (#28) is built: the streaming text is deliberately *not* a live region (one that changes per token makes a screen reader restart), a separate polite status says "answer coming" on send and reads the finished answer once; focus returns to the input after sending; source cards use TrustBadge. It still needs the real screen-reader and 3G runs of items 1 and 2. Trust labels (#38) are done: icon + colour + border style + text, text contrast ≥ 8:1 and borders ≥ 4.7:1 in all four states (light only — the site has no dark theme). A greyscale check by a person is still worth doing. | Needs a person and a device. | #36, items 1–2 |
