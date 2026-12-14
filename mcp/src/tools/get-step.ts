import { z } from 'zod';
import { authorityRef, fetchGuide, requiredDocumentList, slugInput, stepKeyOf, stepsOf } from './get-guide';
import {
  blocksToText,
  communityTipsFor,
  countryOf,
  DEFAULT_LOCALE,
  excerpt,
  LIMITS,
  localeInput,
  provenanceOf,
  sitePath,
  stringList,
  text,
  type Locale,
  type ToolDeps,
} from './shared';

export const getStepInput = {
  guideSlug: slugInput.describe('Slug of the guide the step belongs to, e.g. "skaffa-personnummer".'),
  stepKey: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe('The step\'s key, e.g. "samla-dokument" — from get_guide or a search_knowledge step hit.'),
  locale: localeInput,
};

export const GET_STEP_DESCRIPTION =
  'Get one step of a guide in full: which authority to go to (contact details, interpreter, offices, opening hours), ' +
  'documents to bring, cost, time, the direct link to act, and the warning note. Call this when the user is at a specific ' +
  'step ("what do I bring to Skatteverket?", "what does this step cost?"), or after a search_knowledge hit of type "step".';

export async function getStep(deps: ToolDeps, args: { guideSlug: string; stepKey: string; locale?: Locale }) {
  const requested = args.locale ?? DEFAULT_LOCALE;
  const found = await fetchGuide(deps, args.guideSlug, requested, true);
  if (!found) return { found: false as const, guideFound: false, guideSlug: args.guideSlug, locale: requested };

  const { value: guide, locale, stepsLocale } = found;
  const steps = stepsOf(guide);
  const position = steps.findIndex((s, i) => stepKeyOf(s, i) === args.stepKey);
  if (position === -1) {
    return {
      found: false as const,
      guideFound: true,
      guideSlug: args.guideSlug,
      locale,
      availableSteps: steps.map((s, i) => ({ key: stepKeyOf(s, i), title: text(s?.title) })),
    };
  }

  const step = steps[position];
  const key = stepKeyOf(step, position);
  const country = countryOf(guide);
  const titleByKey = new Map(steps.map((s, i) => [stepKeyOf(s, i), text(s?.title)]));

  return {
    found: true as const,
    contentType: 'step' as const,
    guide: { title: text(guide.title), slug: text(guide.slug) },
    number: position + 1,
    totalSteps: steps.length,
    key,
    title: text(step.title),
    description: excerpt(blocksToText(step.description), LIMITS.longTextChars),
    authority: authorityRef(step.authority, true),
    requiredDocuments: requiredDocumentList(step.requiredDocuments),
    prerequisiteSteps: stringList(step.prerequisiteSteps).map((k) => ({ key: k, title: titleByKey.get(k) ?? null })),
    estimatedTime: text(step.estimatedTime),
    cost: text(step.cost),
    actionUrl: text(step.actionUrl),
    warningNote: text(step.warningNote),
    locale,
    // Also true when only the steps fell back to Swedish: the chat's frozen
    // prompt (beslutslogg 17) reads this flag, not stepsLocale.
    translationMissing: locale !== requested || stepsLocale !== requested,
    // The locale the step is written in: `locale`, or sv when this version has no steps of its own.
    stepsLocale,
    country,
    link: sitePath(locale, country, `/guides/${guide.slug}#step-${encodeURIComponent(key)}`),
    // A step is part of its guide and has no provenance of its own.
    provenance: provenanceOf(guide),
    community: await communityTipsFor(deps.strapi, guide.documentId, locale, key),
  };
}
