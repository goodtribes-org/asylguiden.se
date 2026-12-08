import * as cheerio from 'cheerio';
import { ScrapeError } from '../../utils/errors';
import {
  scrapedGuideSchema,
  type ScrapedBodyPart,
  type ScrapedGuide,
  type ScrapedLink,
  type ScrapedStep,
} from './schema';

/**
 * Read the "Så går det till" tab of a Migrationsverket page as ordered steps (#14).
 *
 * Template-driven, not clever. The tab is `<div role="tabpanel"
 * id="sa-gar-det-till">` in the static HTML (hidden with `aria-hidden` until a
 * script shows it), and inside it every `<h2>` is one step of the process, in
 * order. That is the only structure trusted here:
 *
 *  - step = an `<h2>`; its content = everything after it in document order up
 *    to the next `<h2>` — the headings sit in different layout containers, so
 *    "siblings" would miss most of the text. `<h3>`/`<h4>` are kept as text.
 *  - links → absolute URLs; never `/flikar/` (disallowed by robots.txt), never
 *    an anchor on the same page.
 *  - required documents ONLY when a paragraph that says "ta med", "bifoga" or
 *    "lämna in" is immediately followed by a list. Anything looser guesses, and
 *    a wrong document list looks exactly as complete as a right one.
 *
 * Fewer than two steps (or more than MAX_STEPS) is a `ScrapeError`, never an empty or one-step guide.
 * The error context carries sizes and ids only — no page text.
 */

const PANEL_SELECTOR = 'div[role="tabpanel"]#sa-gar-det-till';
const BLOCK_SELECTOR = 'h2, h3, h4, p, ul, ol';
/**
 * More step headings than any single process on the site has. A tab with more
 * is several processes side by side (one per permit type), and reading it as
 * one ordered path would be wrong.
 */
export const MAX_STEPS = 15;
const DOCUMENT_CUE = /\b(ta med|bifoga|lämna in)/i;

/** NFC, every run of whitespace (nbsp included) to one space, trimmed. */
export function normalizeText(value: string): string {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/**
 * The page title without its leading section word.
 *
 * The `<h1>` carries the title twice: once as assistive text and once
 * `aria-hidden`, where the section word ("Du vill ansöka", "Du väntar på
 * beslut") is its own `<span>`. Read the visible-to-screen-readers copy and
 * strip the section word found in the hidden one.
 */
function readTitle($: cheerio.CheerioAPI): string {
  const h1 = $('h1').first();
  if (h1.length === 0) return '';

  const hidden = h1.find('[aria-hidden="true"]').first();
  const section = normalizeText(hidden.children('span').first().text());

  const assistive = h1.children('span').filter((_, el) => $(el).attr('aria-hidden') !== 'true').first();
  let title = normalizeText(assistive.length > 0 ? assistive.text() : h1.text());
  if (assistive.length === 0 && hidden.length > 0) {
    // No assistive copy: the whole h1 text would hold the title twice.
    title = normalizeText(hidden.text());
  }
  if (section && title.startsWith(section)) {
    title = normalizeText(title.slice(section.length));
  }
  return title;
}

/** Absolute, fragment-free http(s) link, or null if it must not be kept. */
function resolveLink(href: string | undefined, pageUrl: string): string | null {
  if (!href || href.startsWith('#')) return null;
  let url: URL;
  try {
    url = new URL(href, pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.pathname.includes('/flikar/')) return null;
  url.hash = '';
  const page = new URL(pageUrl);
  page.hash = '';
  if (url.href === page.href) return null;
  return url.href;
}

export function scrapeGuidePage(html: string, pageUrl: string): ScrapedGuide {
  const $ = cheerio.load(html);
  const panel = $(PANEL_SELECTOR).first();

  if (panel.length === 0) {
    throw new ScrapeError('no "Så går det till" tab panel on the page', {
      url: pageUrl,
      htmlLength: html.length,
      tabpanels: $('[role="tabpanel"]')
        .toArray()
        .map((el) => $(el).attr('id') ?? null),
    });
  }

  const blocks = panel
    .find(BLOCK_SELECTOR)
    .toArray()
    // A <p> inside a list item belongs to the list, which is read whole.
    .filter((el) => $(el).parentsUntil(panel, 'p, ul, ol').length === 0);

  type Draft = { title: string; body: ScrapedBodyPart[]; links: ScrapedLink[]; documents: { label: string }[] };
  const steps: Draft[] = [];
  let current: Draft | null = null;

  for (const el of blocks) {
    const node = $(el);
    const tag = el.tagName.toLowerCase();

    if (tag === 'h2') {
      current = { title: normalizeText(node.text()), body: [], links: [], documents: [] };
      steps.push(current);
      continue;
    }
    // Text before the first step heading is an introduction, not a step.
    if (!current) continue;
    const step: Draft = current;

    const seen = new Set(step.links.map((l) => l.url));
    const anchors = node.find('a[href]').toArray();
    for (const a of anchors) {
      const url = resolveLink($(a).attr('href'), pageUrl);
      const label = normalizeText($(a).text());
      if (url && label && !seen.has(url)) {
        seen.add(url);
        step.links.push({ label, url });
      }
    }

    if (tag === 'ul' || tag === 'ol') {
      const items = node
        .children('li')
        .toArray()
        .map((li) => normalizeText($(li).text()))
        .filter(Boolean);
      if (items.length === 0) continue;
      step.body.push({ kind: 'list', items });

      const previous = node.prev();
      if (previous.is('p') && DOCUMENT_CUE.test(normalizeText(previous.text()))) {
        step.documents.push(...items.map((label) => ({ label })));
      }
      continue;
    }

    if (tag === 'h3' || tag === 'h4') {
      const text = normalizeText(node.text());
      if (text) step.body.push({ kind: 'text', text });
      continue;
    }

    // <p>: one text part per <br>-separated line, so "<strong>Lead</strong><br>Detail"
    // reads as two sentences rather than one run-on line.
    const whole = normalizeText(node.text());
    const linkText = normalizeText(anchors.map((a) => $(a).text()).join(' '));
    if (!whole || (anchors.length > 0 && whole === linkText)) {
      // Empty, or nothing but links — those are already in step.links.
      continue;
    }
    let line = '';
    for (const child of node.contents().toArray()) {
      if ('tagName' in child && child.tagName.toLowerCase() === 'br') {
        if (normalizeText(line)) step.body.push({ kind: 'text', text: normalizeText(line) });
        line = '';
      } else {
        line += `${$(child).text()} `;
      }
    }
    if (normalizeText(line)) step.body.push({ kind: 'text', text: normalizeText(line) });
  }

  if (steps.length < 2) {
    throw new ScrapeError('the "Så går det till" tab has fewer than two step headings', {
      url: pageUrl,
      htmlLength: html.length,
      h2Count: steps.length,
    });
  }

  if (steps.length > MAX_STEPS) {
    throw new ScrapeError('the "Så går det till" tab has more step headings than one process', {
      url: pageUrl,
      htmlLength: html.length,
      h2Count: steps.length,
      max: MAX_STEPS,
    });
  }

  const result = scrapedGuideSchema.safeParse({
    title: readTitle($),
    sourceUrl: pageUrl,
    steps: steps as ScrapedStep[],
  });
  if (!result.success) {
    // Paths and messages only: a Zod issue can echo the received value, and
    // that value is page text.
    throw new ScrapeError('scraped guide failed validation', {
      url: pageUrl,
      htmlLength: html.length,
      stepCount: steps.length,
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
    });
  }
  return result.data;
}
