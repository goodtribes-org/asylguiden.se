import { z } from 'zod';
import {
  blocksToText,
  bool,
  communityTipsFor,
  countryOf,
  DEFAULT_LOCALE,
  excerpt,
  LIMITS,
  localeInput,
  PROVENANCE_POPULATE,
  provenanceOf,
  sitePath,
  stringList,
  text,
  withLocaleFallback,
  type Locale,
  type ToolDeps,
} from './shared';

export const slugInput = z.string().trim().regex(/^[a-z0-9-]{1,120}$/, 'a slug: lower-case letters, digits and hyphens');

export const getGuideInput = {
  slug: slugInput.describe('Guide slug, e.g. "skaffa-personnummer" — from a search_knowledge hit.'),
  locale: localeInput,
};

export const GET_GUIDE_DESCRIPTION =
  'Get one complete step-by-step guide: every step in order, with the authority to visit, documents to bring, cost, time, ' +
  'warnings, prerequisite guides, and community tips (separately). Call this when the user asks how to do something that ' +
  'is a process ("how do I get a personnummer", "what do I do first") and you have the guide slug from search_knowledge. ' +
  'Use get_step instead when they ask about one step only.';

/**
 * The populate path the guide page uses (frontend GUIDE_DETAIL_POPULATE, #7).
 * Strapi populates neither nested relations nor components by default, and
 * silently leaves out what it was not asked for — so provenance is spelled out.
 */
function guidePopulate(fullAuthority: boolean) {
  return {
    country: { fields: ['code', 'name'] },
    category: { fields: ['name', 'slug'] },
    prerequisites: { fields: ['title', 'slug', 'summary'] },
    steps: {
      populate: {
        authority: fullAuthority
          ? {
              fields: ['name', 'slug', 'website', 'phone', 'interpreterAvailable', 'languagesSupported', 'bookingRequired'],
              populate: { offices: true },
            }
          : { fields: ['name', 'slug', 'website', 'phone', 'interpreterAvailable'] },
        requiredDocuments: true,
      },
    },
    provenance: PROVENANCE_POPULATE,
  };
}

/**
 * One published guide by slug, in the requested locale or else the default one.
 *
 * Steps are localized (beslutslogg 28): a locale's version has its own steps,
 * with the same keys as sv. A version that has none gets the Swedish steps,
 * and `stepsLocale` says so — a guide without its path is no answer, and the
 * caller must know the steps are not in the reader's language.
 */
export async function fetchGuide(deps: ToolDeps, slug: string, locale: Locale, fullAuthority: boolean) {
  const lookup = async (l: Locale) => {
    const res = await deps.strapi.find('guides', {
      locale: l,
      filters: { slug: { $eq: slug } },
      populate: guidePopulate(fullAuthority),
      pagination: { page: 1, pageSize: 1 },
    });
    return res.data[0] ?? null;
  };
  const found = await withLocaleFallback(locale, lookup);
  if (!found) return null;
  if (found.locale === DEFAULT_LOCALE || stepsOf(found.value).length > 0) {
    return { ...found, stepsLocale: found.locale };
  }
  const source = await lookup(DEFAULT_LOCALE);
  if (!source || stepsOf(source).length === 0) return { ...found, stepsLocale: found.locale };
  return { value: { ...found.value, steps: stepsOf(source) }, locale: found.locale, stepsLocale: DEFAULT_LOCALE as Locale };
}

/** A guide's steps, in order — the component array IS the order (#7). */
export function stepsOf(guide: Record<string, any>): Record<string, any>[] {
  return Array.isArray(guide?.steps) ? guide.steps : [];
}

/**
 * The authority a step points to. `phone` is null when the CMS has none —
 * deliberately empty on every seeded authority (#9). Never fill it in: an
 * emergency or contact number must come from data, never be generated (#27).
 */
export function authorityRef(a: Record<string, any> | null | undefined, full: boolean) {
  if (!a) return null;
  const ref: Record<string, unknown> = {
    name: text(a.name),
    slug: text(a.slug),
    website: text(a.website),
    phone: text(a.phone),
    interpreterAvailable: bool(a.interpreterAvailable),
  };
  if (full) {
    ref.languagesSupported = stringList(a.languagesSupported);
    ref.bookingRequired = bool(a.bookingRequired);
    ref.offices = officeList(a.offices);
  }
  return ref;
}

export function officeList(offices: unknown) {
  return (Array.isArray(offices) ? offices : []).map((o: any) => ({
    label: text(o?.label),
    address: text(o?.address),
    postalCode: text(o?.postalCode),
    city: text(o?.city),
    openingHours: text(o?.openingHours),
    notes: text(o?.notes),
  }));
}

export function requiredDocumentList(docs: unknown) {
  return (Array.isArray(docs) ? docs : []).map((d: any) => ({
    label: text(d?.label),
    description: text(d?.description),
    whereToGetIt: text(d?.whereToGetIt),
  }));
}

/** A step's own key, or its position when an old entry has none — the same rule the index uses. */
export function stepKeyOf(step: Record<string, any>, position: number): string {
  return text(step?.key) ?? String(position + 1);
}

export async function getGuide(deps: ToolDeps, args: { slug: string; locale?: Locale }) {
  const requested = args.locale ?? DEFAULT_LOCALE;
  const found = await fetchGuide(deps, args.slug, requested, false);
  if (!found) return { found: false as const, slug: args.slug, locale: requested };

  const { value: guide, locale, stepsLocale } = found;
  const country = countryOf(guide);
  const steps = stepsOf(guide);
  const titleByKey = new Map(steps.map((s, i) => [stepKeyOf(s, i), text(s?.title)]));

  return {
    found: true as const,
    contentType: 'guide' as const,
    title: text(guide.title),
    slug: text(guide.slug),
    summary: text(guide.summary),
    locale,
    // Also true when only the steps fell back to Swedish: the chat's frozen
    // prompt (beslutslogg 17) reads this flag, not stepsLocale.
    translationMissing: locale !== requested || stepsLocale !== requested,
    // The locale the steps are written in: `locale`, or sv when this version has no steps of its own.
    stepsLocale,
    country,
    category: text(guide.category?.slug),
    estimatedTotalTime: text(guide.estimatedTotalTime),
    link: sitePath(locale, country, `/guides/${guide.slug}`),
    provenance: provenanceOf(guide),
    prerequisiteGuides: (Array.isArray(guide.prerequisites) ? guide.prerequisites : []).map((g: any) => ({
      title: text(g?.title),
      slug: text(g?.slug),
      summary: excerpt(g?.summary, LIMITS.excerptChars),
    })),
    // In array order — the component array IS the order (#7).
    steps: steps.map((step, position) => ({
      number: position + 1,
      key: stepKeyOf(step, position),
      title: text(step.title),
      description: excerpt(blocksToText(step.description), LIMITS.stepTextInGuideChars),
      authority: authorityRef(step.authority, false),
      requiredDocuments: requiredDocumentList(step.requiredDocuments),
      prerequisiteSteps: stringList(step.prerequisiteSteps).map((key) => ({ key, title: titleByKey.get(key) ?? null })),
      estimatedTime: text(step.estimatedTime),
      cost: text(step.cost),
      actionUrl: text(step.actionUrl),
      warningNote: text(step.warningNote),
    })),
    community: await communityTipsFor(deps.strapi, guide.documentId, locale),
  };
}
