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
