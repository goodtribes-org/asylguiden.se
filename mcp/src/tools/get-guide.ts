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

/** One published guide by slug, in the requested locale or else the default one. */
export async function fetchGuide(deps: ToolDeps, slug: string, locale: Locale, fullAuthority: boolean) {
  return withLocaleFallback(locale, async (l) => {
    const res = await deps.strapi.find('guides', {
      locale: l,
      filters: { slug: { $eq: slug } },
      populate: guidePopulate(fullAuthority),
      pagination: { page: 1, pageSize: 1 },
    });
    return res.data[0] ?? null;
  });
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

  const { value: guide, locale } = found;
  const country = countryOf(guide);
  const steps: Record<string, any>[] = Array.isArray(guide.steps) ? guide.steps : [];
  const titleByKey = new Map(steps.map((s, i) => [stepKeyOf(s, i), text(s?.title)]));

  return {
    found: true as const,
    contentType: 'guide' as const,
    title: text(guide.title),
    slug: text(guide.slug),
    summary: text(guide.summary),
    locale,
    translationMissing: locale !== requested,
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
