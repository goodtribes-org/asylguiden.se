/**
 * The shape every searchable thing takes in Meilisearch, and how each Strapi
 * content type is turned into it (#20).
 *
 * All content types share ONE index. That is what lets a search return a single
 * relevance-ranked list across articles, guides, steps, concepts,
 * authorities and FAQs, filtered by `contentType` when a surface wants only one kind.
 *
 * Sharing an index has two consequences that this module exists to handle:
 *
 *  - Meilisearch has no per-field weights, only the ORDER of
 *    `searchableAttributes`, and that order applies to the whole index. A
 *    concept's `term` and an authority's `name` therefore have to land in the
 *    same `title` field as an article's title, or the ordering means nothing
 *    for them. Every transformer normalises to `SearchDocument`.
 *  - Relations are flattened to plain strings (`country` → its code, `category`
 *    → its slug). Filtering on nested objects is clumsy, and the frontend
 *    filters on these.
 *
 * Adding a content type is one entry in `SEARCHABLE_CONTENT_TYPES` plus a
 * label in the frontend messages (community tips, #36, are the example).
 */

/** Every index-level setting lives here, as code — never clicked in admin. */
export const SEARCH_INDEX = 'content';

/**
 * Words Meilisearch ignores in a query (#88).
 *
 * People type questions — "vad är bankid", "hur får jag personnummer" — and
 * Meilisearch's default `matchingStrategy: last` only ever drops words from the
 * END of a query. The question words at the start therefore had to match
 * something, so the subject at the end was the first thing given up, and
 * "hur får jag personnummer" found nothing at all. Ignoring these words leaves
 * the subject.
 *
 * Only function words: question words, pronouns, auxiliaries, prepositions,
 * conjunctions. Never a word that can carry the meaning of a query on its own.
 * Stop words are index-wide, and the index holds every locale, so the list is
 * the union of the languages here. Swedish (the content language) and English
 * only: a list for ar/fa/ti/so/uk needs a native speaker's review first.
 * A query made ONLY of stop words is still searched as typed.
 *
 * Changing this list makes Meilisearch re-index the whole index once, on the
 * next backend start (the settings check in sync.ts).
 */
const STOP_WORDS = {
  sv: [
    'att', 'av', 'de', 'dem', 'den', 'denna', 'dessa', 'det', 'detta', 'din', 'dina',
    'ditt', 'du', 'efter', 'ej', 'eller', 'en', 'er', 'era', 'ert', 'ett', 'från', 'för',
    'får', 'ha', 'hade', 'han', 'har', 'hon', 'hos', 'hur', 'i', 'inte', 'jag', 'kan',
    'man', 'med', 'mig', 'min', 'mina', 'mitt', 'måste', 'ni', 'nu', 'när', 'och', 'om',
    'oss', 'på', 'ska', 'skall', 'som', 'till', 'under', 'upp', 'ut', 'var', 'vad',
    'varför', 'vart', 'vem', 'vi', 'vid', 'vilka', 'vilken', 'vilket', 'åt', 'är', 'över',
  ],
  en: [
    'a', 'about', 'am', 'an', 'and', 'are', 'as', 'at', 'be', 'can', 'could', 'do',
    'does', 'for', 'from', 'how', 'i', 'if', 'in', 'is', 'it', 'me', 'my', 'of', 'on',
    'or', 'should', 'that', 'the', 'there', 'this', 'to', 'was', 'we', 'what', 'when',
    'where', 'which', 'who', 'why', 'with', 'you', 'your',
  ],
};

export const SEARCH_SETTINGS = {
  // Meilisearch REJECTS a filter on an attribute that is not declared here, and
  // both frontend call paths turn that error into an error message, not a
  // result. Every filter the frontend (or the chat, #27) uses must be listed.
  // `parentDocumentId` is how a guide's step documents are found and replaced
  // when the guide changes (see steps.ts).
  filterableAttributes: [
    'locale',
    'country',
    'contentType',
    'category',
    'verificationStatus',
    'parentDocumentId',
    // Community tips (#36) are removed by documentId when unpublished.
    'documentId',
  ],
  // Order is weight: title > aliases > summary > body.
  searchableAttributes: ['title', 'aliases', 'summary', 'body'],
  // Deduplicated: "i" is a stop word in both languages.
  stopWords: [...new Set([...STOP_WORDS.sv, ...STOP_WORDS.en])],
  // rankingRules are deliberately left at Meilisearch's defaults — the baseline
  // configuration from #62 set none. #19 adds `embedders` here once #18 has
  // upgraded Meilisearch; v1.6 does not support them.
};

export type SearchContentType =
  | 'article'
  | 'guide'
  | 'step'
  | 'concept'
  | 'authority'
  | 'faq'
  | 'community-tip';

export interface SearchDocument {
  /** Strapi row id. The plugin derives `_meilisearch_id` (`<type>-<id>`) from it. */
  id: number | string;
  documentId: string;
  contentType: SearchContentType;
  title: string;
  aliases: string[];
  summary: string;
  body: string;
  slug: string | null;
  locale: string | null;
  country: string | null;
  category: string | null;
  verificationStatus: string | null;
  /** True for an unreviewed machine translation of this locale (#16). */
  machineTranslated: boolean;
  [extra: string]: unknown;
}

type Entry = Record<string, any>;

/**
 * Flatten Strapi `blocks` rich text to plain text.
 *
 * Raw block JSON in a searchable field would make node names like "paragraph"
 * or "list-item" match queries. Only the `text` leaves are kept, one line per
 * top-level block.
 */
export function blocksToText(blocks: unknown): string {
  if (!Array.isArray(blocks)) return '';

  const textOf = (node: any): string => {
    if (!node || typeof node !== 'object') return '';
    if (typeof node.text === 'string') return node.text;
    if (Array.isArray(node.children)) return node.children.map(textOf).join('');
    return '';
  };

  return blocks
    .map((block) => {
      // Lists hold one item per child; keep the items apart.
      if (block?.type === 'list' && Array.isArray(block.children)) {
        return block.children.map(textOf).join('\n');
      }
      return textOf(block);
    })
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

/** A short plain-text excerpt for types that have no summary field. */
export function excerpt(text: string, max = 200): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/**
 * `concept.aliases` is a `json` field. Strapi hands it over as whatever was
 * stored, so normalise to a flat array of strings: anything else is not
 * searchable the way "bank id" → BankID needs it to be.
 */
export function normaliseAliases(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  }
  if (typeof value === 'string' && value.trim() !== '') return [value];
  return [];
}

function baseDocument(entry: Entry, contentType: SearchContentType): SearchDocument {
  return {
    id: entry.id,
    documentId: entry.documentId,
    contentType,
    title: '',
    aliases: [],
    summary: '',
    body: '',
    slug: entry.slug ?? null,
    locale: entry.locale ?? null,
    country: entry.country?.code ?? null,
    category: entry.category?.slug ?? null,
    // Null, not a default, when there is no provenance: a missing status must
    // never be indexed as if someone had checked it.
    verificationStatus: entry.provenance?.verificationStatus ?? null,
    // Per locale (#16): this language version is a machine translation nobody
    // has reviewed yet. Read from the entry itself, not provenance — provenance
    // is shared by every locale. Hand-written content and types without the
    // fields index as false.
    machineTranslated: entry.machineTranslated === true && entry.humanReviewed !== true,
  };
}

export function articleDocument(entry: Entry): SearchDocument {
  return {
    ...baseDocument(entry, 'article'),
    title: entry.title ?? '',
    summary: entry.summary ?? '',
    body: blocksToText(entry.content),
  };
}

export function guideDocument(entry: Entry): SearchDocument {
  const steps: Entry[] = Array.isArray(entry.steps) ? entry.steps : [];
  return {
    ...baseDocument(entry, 'guide'),
    title: entry.title ?? '',
    summary: entry.summary ?? '',
    // This locale's own step titles (steps are localized, beslutslogg 28).
    // Step titles only. The steps' full text is indexed as separate `step`
    // documents (steps.ts); repeating it here would make every step query
    // return the guide as a duplicate hit.
    body: steps.map((step) => step?.title).filter(Boolean).join('\n'),
  };
}

export function conceptDocument(entry: Entry): SearchDocument {
  return {
    ...baseDocument(entry, 'concept'),
    title: entry.term ?? '',
    aliases: normaliseAliases(entry.aliases),
    summary: entry.shortDefinition ?? '',
    body: [blocksToText(entry.explanation), blocksToText(entry.whyYouNeedIt)]
      .filter(Boolean)
      .join('\n'),
  };
}

export function authorityDocument(entry: Entry): SearchDocument {
  const body = blocksToText(entry.whatTheyDo);
  return {
    ...baseDocument(entry, 'authority'),
    title: entry.name ?? '',
    summary: excerpt(body),
    body,
  };
}

/**
 * A FAQ (#34). It has no slug: the frontend links a hit to the question's
 * anchor on the FAQ page. Its country is optional (#79); a FAQ without one
 * shows under the default country — the same rule as unassigned articles.
 */
export function faqDocument(entry: Entry): SearchDocument {
  const body = blocksToText(entry.answer);
  return {
    ...baseDocument(entry, 'faq'),
    title: entry.question ?? '',
    summary: excerpt(body),
    body,
  };
}

/**
 * A community tip (#36). Only APPROVED, PUBLISHED tips get here — see
 * communityTipDocuments and sync.ts. The text is user-written: the frontend escapes every highlight
 * (lib/highlight.ts), so it can never be rendered as markup.
 *
 * `verificationStatus` is `community` whatever the provenance says — a tip
 * must never be filterable as anything more official. Private fields
 * (contributor pseudonym, moderation note) are not read here, and the plugin
 * strips them anyway. The slug is the guide's: a hit links to the guide's
 * tips section.
 */
export function communityTipDocument(entry: Entry): SearchDocument {
  const body = typeof entry.body === 'string' ? entry.body : '';
  return {
    ...baseDocument(entry, 'community-tip'),
    title: excerpt(body, 80),
    summary: excerpt(body),
    body,
    slug: entry.relatedGuide?.slug ?? null,
    category: null,
    verificationStatus: 'community',
    guideTitle: entry.relatedGuide?.title ?? '',
    stepKey: entry.relatedStepKey ?? null,
  };
}

/** Only tips an editor has approved are searchable (#36). */
export function isApprovedCommunityTip(entry: Entry): boolean {
  return entry?.moderationStatus === 'approved';
}

/**
 * Search documents for PUBLISHED community tip entries, dropping any that are
 * not approved. One per tip and locale, with an id derived from the tip's
 * documentId (not its row id, which changes on every publish), so a tip can be
 * removed by documentId when it is unpublished.
 *
 * Tips are not plugin-indexed like the types in SEARCHABLE_CONTENT_TYPES: in
 * Strapi 5 the plugin's delete hook fails on unpublish ("Transaction query
 * already complete") and an unpublished entry stays in the index. For tips —
 * reported for personal data, or rejected — that is not acceptable, so
 * sync.ts maintains them itself, like guide steps.
 */
export function communityTipDocuments(
  entries: Entry[],
): Array<SearchDocument & { _meilisearch_id: string }> {
  return entries.filter(isApprovedCommunityTip).map((entry) => ({
    ...communityTipDocument(entry),
    _meilisearch_id: `community-tip-${idPart(entry.documentId)}-${idPart(entry.locale)}`,
  }));
}

/** Populate for the tip entries communityTipDocuments is built from. */
export const COMMUNITY_TIP_POPULATE = {
  country: { fields: ['code'] },
  relatedGuide: { fields: ['slug', 'title'] },
};

/** Meilisearch ids allow only [A-Za-z0-9_-]. */
function idPart(value: unknown): string {
  return String(value ?? '').replace(/[^A-Za-z0-9_-]/g, '_');
}

/**
 * One search document per step of a published guide entry (one locale).
 *
 * Steps are localized (beslutslogg 28): `guide.steps` is that locale's own
 * steps, so each locale's step documents carry its own text. A step keeps its
 * key in every locale, which keeps the ids below stable when a step is
 * translated. A locale whose version has no steps simply has no step
 * documents; search does not fall back to the Swedish ones, since a hit must
 * be in the language it is filtered on.
 *
 * The plugin indexes content types, and a step is a repeatable component, so
 * it can only produce one document per guide. Steps are written by steps.ts
 * instead, with their own ids. Identity is the guide's documentId + locale +
 * the step's `key` (#7), so a hit can deep-link to the right step and a
 * reordering of steps does not change any document id.
 *
 * #19 must chunk on the same unit, or vectors and text end up describing
 * different things.
 */
export function stepDocuments(guide: Entry): Array<SearchDocument & { _meilisearch_id: string }> {
  const parent = guideDocument(guide);
  const steps: Entry[] = Array.isArray(guide.steps) ? guide.steps : [];

  return steps.map((step, position) => {
    const description = blocksToText(step?.description);
    const documents = Array.isArray(step?.requiredDocuments)
      ? step.requiredDocuments.map((doc: Entry) => doc?.label).filter(Boolean)
      : [];
    const stepKey = step?.key || String(position + 1);

    return {
      ...parent,
      _meilisearch_id: `step-${idPart(guide.documentId)}-${idPart(guide.locale)}-${idPart(stepKey)}`,
      id: `${guide.id}-${idPart(stepKey)}`,
      contentType: 'step' as const,
      title: step?.title ?? '',
      aliases: [],
      summary: excerpt(description || step?.warningNote || ''),
      body: [description, step?.warningNote, ...documents].filter(Boolean).join('\n'),
      parentDocumentId: guide.documentId,
      guideTitle: guide.title ?? '',
      stepKey,
      stepNumber: position + 1,
    };
  });
}

/**
 * The searchable content types, keyed by Strapi model name — which must equal
 * the `contentType` their transformer writes (sync.ts deletes by it). The
 * plugin indexes them; sync.ts keeps them in sync on writes (#78).
 * `populate` must load every relation/component a transformer reads — an
 * unpopulated relation reaches it as undefined and silently indexes null.
 */
export const SEARCHABLE_CONTENT_TYPES: Record<
  string,
  { uid: string; populate: string[]; transform: (entry: Entry) => SearchDocument }
> = {
  article: {
    uid: 'api::article.article',
    populate: ['category', 'country', 'provenance'],
    transform: articleDocument,
  },
  guide: {
    uid: 'api::guide.guide',
    populate: ['category', 'country', 'provenance', 'steps'],
    transform: guideDocument,
  },
  concept: {
    uid: 'api::concept.concept',
    populate: ['country', 'provenance'],
    transform: conceptDocument,
  },
  authority: {
    uid: 'api::authority.authority',
    populate: ['country', 'provenance'],
    transform: authorityDocument,
  },
  faq: {
    uid: 'api::faq.faq',
    populate: ['category', 'country'],
    transform: faqDocument,
  },
};

/** Populate for the guide entries step documents are built from. */
export const GUIDE_STEP_POPULATE = {
  category: true,
  country: true,
  provenance: true,
  steps: { populate: ['requiredDocuments'] },
};
