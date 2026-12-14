import { createHash } from 'node:crypto';

/**
 * What the model sees, and how its answer goes back into Strapi (#15 criterion 3).
 *
 * The model never sees a block tree. Each translatable piece of a document
 * becomes a *unit*: a plain string field is one unit with one part; a block
 * (paragraph, heading, list item, quote) is one unit whose parts are its inline
 * text nodes in order — including the text inside links. The model translates
 * the parts of a unit together, so a sentence split by bold text or a link
 * still reads as one sentence, and must return exactly as many parts. The tree
 * is then rebuilt from the source by swapping texts in the same order, so
 * headings, list nesting, marks and link URLs cannot change.
 *
 * Never sent: link URLs, code blocks, inline `code` text, image blocks and
 * whitespace-only text nodes. Fields that must stay verbatim (slug, authority
 * names, concept terms, source URLs) are copied, not translated.
 *
 * A guide's steps (beslutslogg 29, docs/ops/innehallsjobb.md item 7) are rebuilt
 * from the Swedish steps every time: same count, order, `key`, `authority`,
 * `prerequisiteSteps`, `actionUrl` and document list; only their text is sent.
 *
 * Relations are per locale in Strapi 5 whatever the schema's `localized` flag
 * says, so a new locale starts with none. They are copied from the Swedish
 * version as links to the *target locale's* version of the same document, and
 * only where the target has none yet (beslutslogg 30).
 */

export type FieldKind = 'string' | 'blocks';

export interface RelationSpec {
  field: string;
  /** REST path of the related type, for looking up its target-locale version. */
  path: string;
}

export interface TypeSpec {
  /** REST path segment (the content type's pluralName). */
  path: string;
  /** Localized fields that are translated. */
  translate: ReadonlyArray<readonly [field: string, kind: FieldKind]>;
  /**
   * Localized fields copied verbatim to the target locale. `slug` is here
   * because Strapi 5 treats every uid field as localized whatever the schema
   * says; the others are names and terms that must not be translated
   * (#15 criterion 4) or source references (#4: sourceUrl is a dedup key).
   */
  copy: readonly string[];
  /** Relations copied from sv onto the target locale (mapped by documentId). */
  relations: readonly RelationSpec[];
  /** Guide steps: rebuilt from sv with their text translated. */
  steps?: true;
  /**
   * Non-localized fields (not relations), copied from the sv *draft* only when
   * the target locale is created. Strapi 5 shares them between locales: it
   * copies the new locale's values onto every other locale's draft, and on
   * create it fills only plain columns itself, so a component or media field
   * left out would be wiped on the sv draft too (beslutslogg 30).
   */
  shared: readonly string[];
}

/** Media fields among the shared ones, sent as the file id. Media is not localized. */
const SHARED_MEDIA = new Set(['featuredImage']);

/** Translated text of one guide step, in this order. */
const STEP_TEXT: ReadonlyArray<readonly [string, FieldKind]> = [
  ['title', 'string'],
  ['description', 'blocks'],
  ['warningNote', 'string'],
  ['estimatedTime', 'string'],
  ['cost', 'string'],
];
/** Structure of a step, copied from sv as it is. `authority` is handled as a relation. */
const STEP_COPY = ['key', 'prerequisiteSteps', 'actionUrl'] as const;
/** Translated text of one required document; the list itself follows sv. */
const DOCUMENT_TEXT: ReadonlyArray<readonly [string, FieldKind]> = [
  ['label', 'string'],
  ['description', 'string'],
  ['whereToGetIt', 'string'],
];
export const STEP_AUTHORITY_PATH = 'authorities';

/** The types in backend/src/jobs/hooks.ts JOB_CONTENT_TYPES. */
export const TYPE_SPECS: Readonly<Record<string, TypeSpec>> = {
  'api::guide.guide': {
    path: 'guides',
    translate: [
      ['title', 'string'],
      ['summary', 'string'],
      ['estimatedTotalTime', 'string'],
    ],
    copy: ['slug'],
    steps: true,
    // userReportSignals is private (not in REST) and written to every row of
    // the document at once (#37), so Strapi's own copy of it is right.
    shared: ['provenance'],
    relations: [
      { field: 'country', path: 'countries' },
      { field: 'category', path: 'categories' },
      { field: 'prerequisites', path: 'guides' },
    ],
  },
  'api::concept.concept': {
    path: 'concepts',
    translate: [
      ['shortDefinition', 'string'],
      ['explanation', 'blocks'],
      ['whyYouNeedIt', 'blocks'],
    ],
    copy: ['term', 'slug', 'aliases'],
    shared: ['provenance'],
    relations: [
      { field: 'country', path: 'countries' },
      { field: 'relatedConcepts', path: 'concepts' },
    ],
  },
  'api::authority.authority': {
    path: 'authorities',
    translate: [['whatTheyDo', 'blocks']],
    copy: ['name', 'slug'],
    shared: ['type', 'website', 'phone', 'interpreterAvailable', 'languagesSupported', 'bookingRequired', 'offices', 'provenance'],
    relations: [{ field: 'country', path: 'countries' }],
  },
  'api::article.article': {
    path: 'articles',
    translate: [
      ['title', 'string'],
      ['summary', 'string'],
      ['content', 'blocks'],
    ],
    copy: ['slug', 'sourceUrl', 'sourceOrganization'],
    shared: ['featuredImage', 'difficulty', 'estimatedReadTime', 'isFeatured', 'seo', 'provenance'],
    relations: [
      { field: 'category', path: 'categories' },
      { field: 'country', path: 'countries' },
      { field: 'tags', path: 'tags' },
      { field: 'relatedArticles', path: 'articles' },
    ],
  },
};

export interface Unit {
  id: number;
  parts: string[];
}

type TextHolder = { text: string };

/** Inline text nodes of one block that are sent for translation. */
function inlineTexts(children: unknown): TextHolder[] {
  const out: TextHolder[] = [];
  if (!Array.isArray(children)) return out;
  for (const child of children) {
    if (!child || typeof child !== 'object') continue;
    const node = child as Record<string, unknown>;
    if (node.type === 'text') {
      if (typeof node.text !== 'string' || node.code === true || node.text.trim() === '') continue;
      out.push(node as unknown as TextHolder);
    } else if (node.type === 'link') {
      // The link text, never node.url.
      out.push(...inlineTexts(node.children));
    }
  }
  return out;
}

const INLINE_CONTAINERS = new Set(['paragraph', 'heading', 'list-item', 'quote']);

/** Call `visit` once per translatable block, in document order. */
function walkBlocks(blocks: unknown, visit: (texts: TextHolder[]) => void): void {
  if (!Array.isArray(blocks)) return;
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    const node = block as Record<string, unknown>;
    if (node.type === 'list') {
      walkBlocks(node.children, visit);
    } else if (typeof node.type === 'string' && INLINE_CONTAINERS.has(node.type)) {
      // A list item can hold a nested list next to its inline text.
      const texts = inlineTexts(node.children);
      if (texts.length > 0) visit(texts);
      const nested = Array.isArray(node.children)
        ? node.children.filter((c) => c && typeof c === 'object' && (c as any).type === 'list')
        : [];
      walkBlocks(nested, visit);
    }
    // code, image and anything unknown: left exactly as they are.
  }
}

function walkFields(
  obj: Record<string, any>,
  fields: ReadonlyArray<readonly [string, FieldKind]>,
  visit: (texts: TextHolder[]) => void,
): void {
  for (const [field, kind] of fields) {
    if (kind === 'string') {
      if (typeof obj[field] === 'string' && obj[field].trim() !== '') {
        const holder: TextHolder = { text: obj[field] };
        visit([holder]);
        obj[field] = holder.text;
      }
    } else {
      walkBlocks(obj[field], visit);
    }
  }
}

/**
 * Walk every translatable unit of `doc` (mutable), calling `visit` with the
 * holders whose `.text` makes up that unit. Used for both directions, so
 * extraction and reinstatement can never disagree about the order: the
 * document's own fields, then each step's text, then its documents' text.
 */
function walkUnits(doc: Record<string, any>, spec: TypeSpec, visit: (texts: TextHolder[]) => void): void {
  walkFields(doc, spec.translate, visit);
  if (!spec.steps || !Array.isArray(doc.steps)) return;
  for (const step of doc.steps) {
    walkFields(step, STEP_TEXT, visit);
    for (const document of step.requiredDocuments) walkFields(document, DOCUMENT_TEXT, visit);
  }
}

/** The units to translate, numbered from 0 in document order. */
export function extractUnits(source: Record<string, any>, spec: TypeSpec): Unit[] {
  const units: Unit[] = [];
  const copy = structuredClone(pickFields(source, spec));
  walkUnits(copy, spec, (texts) => units.push({ id: units.length, parts: texts.map((t) => t.text) }));
  return units;
}

/** Keep the source part's leading/trailing whitespace: "Ring " + bold must stay "Call " + bold. */
function keepEdges(source: string, translated: string): string {
  const lead = source.match(/^\s*/)?.[0] ?? '';
  const trail = source.match(/\s*$/)?.[0] ?? '';
  return lead + translated.trim() + trail;
}

/** documentIds of a relation value as Strapi returns it populated (one, many or none). */
export function relationIds(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value == null ? [] : [value];
  return list.map((v) => (v && typeof v === 'object' ? (v as Record<string, unknown>).documentId : undefined)).filter(
    (id): id is string => typeof id === 'string' && id !== '',
  );
}

/** Relation fields of `target` (populated) that hold nothing; all of them when the locale is new. */
export function emptyRelations(target: Record<string, any> | null, spec: TypeSpec): Set<string> {
  return new Set(spec.relations.filter((r) => target == null || relationIds(target[r.field]).length === 0).map((r) => r.field));
}

/** Where the target locale's data may link: which relations to fill, and which documents exist in it. */
export interface Links {
  locale: string;
  /** Relation fields to set (see emptyRelations). Step authorities are always set. */
  fill: ReadonlySet<string>;
  /** Whether the document at `path` has a version in `locale`. */
  exists(path: string, documentId: string): boolean;
}

/**
 * The documents `buildLocaleData` would link to, per REST path, for an
 * existence lookup. `shared` is the sv draft when the locale is being created.
 */
export function linkTargets(
  source: Record<string, any>,
  spec: TypeSpec,
  fill: ReadonlySet<string>,
  shared: Record<string, any> | null = null,
): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const add = (path: string, ids: string[]) => {
    if (ids.length === 0) return;
    const set = out.get(path) ?? new Set<string>();
    ids.forEach((id) => set.add(id));
    out.set(path, set);
  };
  for (const r of spec.relations) if (fill.has(r.field)) add(r.path, relationIds(source[r.field]));
  if (spec.steps && Array.isArray(source.steps)) {
    for (const step of source.steps) add(STEP_AUTHORITY_PATH, relationIds(step?.authority));
  }
  if (shared) add(STEP_AUTHORITY_PATH, relationIds(shared.provenance?.sourceAuthority));
  return new Map([...out].map(([path, ids]) => [path, [...ids]]));
}

/** A link left out because the related document has no version in the target locale. Ids only. */
export interface Omitted {
  field: string;
  documentId: string;
}

/**
 * The shared fields for a new locale, from the sv draft: component ids
 * removed, media as file ids, and provenance.sourceAuthority mapped to the
 * target locale. Null when that authority has no version there: the locale
 * cannot be created without wiping the link on the sv draft, so the caller
 * waits (beslutslogg 30).
 */
export function sharedData(
  draft: Record<string, any>,
  spec: TypeSpec,
  links: Pick<Links, 'locale' | 'exists'>,
): { data: Record<string, unknown> } | { missing: Omitted } {
  const data: Record<string, unknown> = {};
  for (const field of spec.shared) {
    if (draft[field] === undefined) continue;
    const value = structuredClone(draft[field]);
    if (SHARED_MEDIA.has(field)) {
      data[field] = mediaId(value);
    } else if (field === 'seo' && value && typeof value === 'object') {
      value.ogImage = mediaId(value.ogImage);
      data[field] = stripIds(value);
    } else if (field === 'provenance' && value && typeof value === 'object') {
      const authority = relationIds(value.sourceAuthority)[0];
      delete value.sourceAuthority;
      if (authority) {
        if (!links.exists(STEP_AUTHORITY_PATH, authority)) {
          return { missing: { field: 'provenance.sourceAuthority', documentId: authority } };
        }
        value.sourceAuthority = connect([authority], links.locale);
      }
      data[field] = stripIds(value);
    } else {
      data[field] = stripIds(value);
    }
  }
  return { data };
}

function mediaId(value: unknown): number | null {
  const id = value && typeof value === 'object' ? (value as Record<string, unknown>).id : undefined;
  return typeof id === 'number' ? id : null;
}

/** Component values without their `id`s, so Strapi creates new components. */
function stripIds(value: any): any {
  if (Array.isArray(value)) return value.map(stripIds);
  if (value && typeof value === 'object' && !('connect' in value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (k !== 'id' && k !== 'documentId') out[k] = stripIds(v);
    return out;
  }
  return value;
}

/** REST `populate` for the sv draft whose shared fields a new locale copies. */
export function sharedPopulate(spec: TypeSpec): Record<string, string> {
  const params: Record<string, string> = {};
  for (const field of spec.shared) {
    if (field === 'provenance') params['populate[provenance][populate][sourceAuthority][fields][0]'] = 'documentId';
    else if (field === 'seo') params['populate[seo][populate][ogImage][fields][0]'] = 'id';
    else if (field === 'offices') params['populate[offices]'] = 'true';
    else if (SHARED_MEDIA.has(field)) params[`populate[${field}][fields][0]`] = 'id';
  }
  return params;
}

const connect = (ids: string[], locale: string) => ({ connect: ids.map((documentId) => ({ documentId, locale })) });

/**
 * The target locale's data: translated fields rebuilt from the source tree,
 * copied fields verbatim, steps rebuilt from sv, relations mapped to the
 * target locale, and the #16 flags. `translations` must already be validated
 * against the units (see batch.ts classifyResult).
 */
export function buildLocaleData(
  source: Record<string, any>,
  spec: TypeSpec,
  translations: ReadonlyMap<number, string[]>,
  links: Links,
): { data: Record<string, unknown>; omitted: Omitted[] } {
  const data = structuredClone(pickFields(source, spec));
  let id = 0;
  walkUnits(data, spec, (texts) => {
    const parts = translations.get(id);
    if (!parts || parts.length !== texts.length) {
      throw new Error(`unit ${id}: translation does not match the source`);
    }
    texts.forEach((holder, i) => {
      holder.text = keepEdges(holder.text, parts[i]);
    });
    id += 1;
  });

  const omitted: Omitted[] = [];
  if (Array.isArray(data.steps)) {
    data.steps.forEach((step: Record<string, any>, i: number) => {
      const authority = step.authority as string | null;
      delete step.authority;
      if (authority == null) return;
      if (links.exists(STEP_AUTHORITY_PATH, authority)) step.authority = connect([authority], links.locale);
      else omitted.push({ field: `steps[${i}].authority`, documentId: authority });
    });
  }
  for (const r of spec.relations) {
    if (!links.fill.has(r.field)) continue;
    const keep: string[] = [];
    for (const documentId of relationIds(source[r.field])) {
      if (links.exists(r.path, documentId)) keep.push(documentId);
      else omitted.push({ field: r.field, documentId });
    }
    if (keep.length > 0) data[r.field] = connect(keep, links.locale);
  }

  // beslutslogg 25 / docs/ops/innehallsjobb.md rule 6. Never humanReviewed: true.
  data.machineTranslated = true;
  data.humanReviewed = false;
  return { data, omitted };
}

/**
 * One step as the target locale gets it: the sv structure, text still in
 * Swedish (walkUnits replaces it), no component ids (a PUT with new
 * components replaces the old ones), authority as a bare documentId.
 */
function pickStep(step: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const field of STEP_COPY) if (step[field] !== undefined) out[field] = step[field];
  for (const [field] of STEP_TEXT) if (step[field] !== undefined) out[field] = step[field];
  out.authority = relationIds(step.authority)[0] ?? null;
  out.requiredDocuments = (Array.isArray(step.requiredDocuments) ? step.requiredDocuments : []).map(
    (d: Record<string, any>) => {
      const doc: Record<string, any> = {};
      for (const [field] of DOCUMENT_TEXT) if (d?.[field] !== undefined) doc[field] = d[field];
      return doc;
    },
  );
  return out;
}

function pickFields(source: Record<string, any>, spec: TypeSpec): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [field] of spec.translate) if (source[field] !== undefined) out[field] = source[field];
  for (const field of spec.copy) if (source[field] !== undefined) out[field] = source[field];
  if (spec.steps && Array.isArray(source.steps)) out.steps = source.steps.map(pickStep);
  return out;
}

/** REST `populate` for reading the sv source: relation documentIds and the steps. */
export function sourcePopulate(spec: TypeSpec): Record<string, string> {
  const params = relationPopulate(spec);
  if (spec.steps) {
    params['populate[steps][populate][authority][fields][0]'] = 'documentId';
    params['populate[steps][populate][requiredDocuments]'] = 'true';
  }
  return params;
}

/** REST `populate` for the target locale: just enough to see which relations are empty. */
export function relationPopulate(spec: TypeSpec): Record<string, string> {
  const params: Record<string, string> = {};
  for (const r of spec.relations) params[`populate[${r.field}][fields][0]`] = 'documentId';
  return params;
}

/**
 * The `source_hash` of a job: the fields this worker reads plus the target
 * locales, so an unchanged republish is skipped but adding a locale is not.
 * Steps count (their authority as a documentId); document-level relations do
 * not, since they are only ever filled where the target has none.
 */
export function sourceHash(source: Record<string, any>, spec: TypeSpec, locales: readonly string[]): string {
  const payload = JSON.stringify({ fields: pickFields(source, spec), locales: [...locales].sort() });
  return createHash('sha256').update(payload).digest('hex');
}
