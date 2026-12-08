/**
 * The Migrationsverket pages this collector turns into guide drafts (#14).
 *
 * A fixed list, not a crawl. Every page here uses the Sitevision template whose
 * "Så går det till" tab (`<div role="tabpanel" id="sa-gar-det-till">`) is in the
 * page's own static HTML, and each was checked against the sitemap: the page
 * has a `<page>/flikar/sa-gar-det-till.html` sibling. Those `/flikar/` URLs are
 * disallowed by robots.txt (any path containing `/flikar/`), so the collector fetches
 * only the parent page listed here.
 *
 * The "Ansök" tab is deliberately not used: it mixes requirements, fees and
 * steps, and cannot be read as an ordered process without guessing.
 *
 * Left out after checking them (2026-12-08):
 *  - `/du-vantar-pa-beslut/internationellt-skydd-asyl/du-har-ansokt-om-internationellt-skydd-asyl.html`
 *    carries the same tab, word for word, as the "att ansöka" page below — a
 *    second guide would be a duplicate for editors to keep in step.
 *  - `/du-vantar-pa-beslut/arbeta/du-har-ansokt-for-forsta-gangen.html` has
 *    over a hundred `<h2>` in the tab: one block per permit type, not one
 *    process. It fails the step-count guard, as it should.
 *
 * Adding a page: confirm the tab exists in the sitemap, add it here with the
 * category it belongs to, and run the collector once locally.
 */

export const MIGRATIONSVERKET_ORIGIN = 'https://www.migrationsverket.se';

export interface GuideTarget {
  /** Absolute URL of the parent page — never a `/flikar/` URL. */
  url: string;
  /** Slug of a seeded `category`. */
  category: 'juridik-och-rattigheter' | 'arbete-och-inkomst';
}

const page = (path: string, category: GuideTarget['category']): GuideTarget => ({
  url: `${MIGRATIONSVERKET_ORIGIN}${path}`,
  category,
});

export const GUIDE_TARGETS: GuideTarget[] = [
  page(
    '/du-vill-ansoka/internationellt-skydd-asyl/att-ansoka-om-internationellt-skydd-asyl.html',
    'juridik-och-rattigheter',
  ),
  page(
    '/du-vantar-pa-beslut/internationellt-skydd-asyl/du-har-ansokt-om-forlangning.html',
    'juridik-och-rattigheter',
  ),
  page('/du-vill-ansoka/arbeta/anstalld-eller-egen-foretagare/anstalld.html', 'arbete-och-inkomst'),
];
