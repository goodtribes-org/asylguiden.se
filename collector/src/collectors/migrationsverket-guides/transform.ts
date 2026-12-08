import { bulletList, paragraph, text } from '../../blocks/builder';
import type { GuidePayload, GuideStepPayload, ParagraphBlock, StrapiBlock } from '../../strapi/types';
import { slugify } from '../../utils/slug';
import { guidePayloadSchema, type ScrapedGuide, type ScrapedStep } from './schema';

/**
 * Turn a scraped "Så går det till" tab into a guide draft payload (#14).
 *
 * Only what the page states is written: title, ordered steps, their text,
 * links and — where the page lists them — required documents. `warningNote`,
 * `cost` and `estimatedTime` are left empty on purpose: they cannot be read
 * off this template reliably, and a wrong warning or cost is worse than none.
 *
 * The provenance is always `machine-draft` with the exact page URL. Never
 * `lastVerifiedAt`/`verifiedBy`: those mean a human checked it.
 */

export const SUMMARY_MAX = 300;

export interface GuideRefs {
  countryId: string;
  categoryId?: string | null;
  authorityId?: string | null;
}

function linkParagraph(label: string, url: string): ParagraphBlock {
  return { type: 'paragraph', children: [{ type: 'link', url, children: [text(label)] }] };
}

function describe(step: ScrapedStep): StrapiBlock[] {
  const blocks: StrapiBlock[] = step.body.map((part) =>
    part.kind === 'list' ? bulletList(part.items) : paragraph(part.text),
  );
  for (const link of step.links) blocks.push(linkParagraph(link.label, link.url));
  return blocks;
}

/** First link to an e-service or a form (PDF) — where the reader does the thing. */
function actionUrlOf(step: ScrapedStep): string | undefined {
  return step.links.find((l) => {
    const { pathname } = new URL(l.url);
    return pathname.startsWith('/e-tjanster') || pathname.toLowerCase().endsWith('.pdf');
  })?.url;
}

export function truncate(value: string, max = SUMMARY_MAX): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function summaryOf(guide: ScrapedGuide): string {
  for (const step of guide.steps) {
    const first = step.body.find((p) => p.kind === 'text');
    if (first && first.kind === 'text') return truncate(first.text);
  }
  // Every step is lists only — fall back to the first step's title.
  return truncate(guide.steps[0].title);
}

/** Unique, stable step keys: the slugified title, `-2`, `-3` … on a clash. */
export function stepKeys(titles: string[]): string[] {
  const used = new Set<string>();
  return titles.map((title, i) => {
    const base = slugify(title) || `steg-${i + 1}`;
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
    used.add(key);
    return key;
  });
}

export function guideSlug(title: string): string {
  return `migrationsverket-${slugify(title)}`;
}

export function toGuidePayload(guide: ScrapedGuide, refs: GuideRefs): GuidePayload {
  const keys = stepKeys(guide.steps.map((s) => s.title));
  const authority = refs.authorityId ?? undefined;

  const steps: GuideStepPayload[] = guide.steps.map((step, i) => {
    const actionUrl = actionUrlOf(step);
    return {
      key: keys[i],
      title: step.title,
      description: describe(step),
      ...(authority ? { authority } : {}),
      ...(actionUrl ? { actionUrl } : {}),
      requiredDocuments: step.documents.map((d) => ({ label: d.label })),
      // The tab is an ordered process: each step follows the one before it.
      prerequisiteSteps: i === 0 ? [] : [keys[i - 1]],
    };
  });

  const payload: GuidePayload = {
    title: guide.title,
    slug: guideSlug(guide.title),
    summary: summaryOf(guide),
    country: refs.countryId,
    ...(refs.categoryId ? { category: refs.categoryId } : {}),
    // Extracted from the Swedish source, not translated (#16's flag is about
    // translation only).
    machineTranslated: false,
    steps,
    provenance: {
      verificationStatus: 'machine-draft',
      sourceUrl: guide.sourceUrl,
      ...(authority ? { sourceAuthority: authority } : {}),
    },
  };

  // Validate what will be written, not just what was scraped. The schema has
  // no transforms, so the checked object is the one returned.
  guidePayloadSchema.parse(payload);
  return payload;
}
