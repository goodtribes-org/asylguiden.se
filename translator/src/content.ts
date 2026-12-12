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
 */

export type FieldKind = 'string' | 'blocks';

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
}

/** The types in backend/src/jobs/hooks.ts JOB_CONTENT_TYPES. */
export const TYPE_SPECS: Readonly<Record<string, TypeSpec>> = {
  'api::guide.guide': {
    path: 'guides',
    // `steps` is a non-localized component, shared by every locale, so it is
    // not translatable without a schema change (see beslutslogg 28).
    translate: [
      ['title', 'string'],
      ['summary', 'string'],
      ['estimatedTotalTime', 'string'],
    ],
    copy: ['slug'],
  },
  'api::concept.concept': {
    path: 'concepts',
    translate: [
      ['shortDefinition', 'string'],
      ['explanation', 'blocks'],
      ['whyYouNeedIt', 'blocks'],
    ],
    copy: ['term', 'slug', 'aliases'],
  },
  'api::authority.authority': {
    path: 'authorities',
    translate: [['whatTheyDo', 'blocks']],
    copy: ['name', 'slug'],
  },
  'api::article.article': {
    path: 'articles',
    translate: [
      ['title', 'string'],
      ['summary', 'string'],
      ['content', 'blocks'],
    ],
    copy: ['slug', 'sourceUrl', 'sourceOrganization'],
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

/**
 * Walk every translatable unit of `doc` (mutable), calling `visit` with the
 * holders whose `.text` makes up that unit. Used for both directions, so
 * extraction and reinstatement can never disagree about the order.
 */
function walkUnits(doc: Record<string, any>, spec: TypeSpec, visit: (texts: TextHolder[]) => void): void {
  for (const [field, kind] of spec.translate) {
    if (kind === 'string') {
      if (typeof doc[field] === 'string' && doc[field].trim() !== '') {
        const holder: TextHolder = { text: doc[field] };
        visit([holder]);
        doc[field] = holder.text;
      }
    } else {
      walkBlocks(doc[field], visit);
    }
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

/**
 * The target locale's data: translated fields rebuilt from the source tree,
 * copied fields verbatim, and the #16 flags. `translations` must already be
 * validated against the units (see results.ts).
 */
export function buildLocaleData(
  source: Record<string, any>,
  spec: TypeSpec,
  translations: ReadonlyMap<number, string[]>,
): Record<string, unknown> {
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
  // beslutslogg 25 / docs/ops/innehallsjobb.md rule 6. Never humanReviewed: true.
  data.machineTranslated = true;
  data.humanReviewed = false;
  return data;
}

function pickFields(source: Record<string, any>, spec: TypeSpec): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [field] of spec.translate) if (source[field] !== undefined) out[field] = source[field];
  for (const field of spec.copy) if (source[field] !== undefined) out[field] = source[field];
  return out;
}

/**
 * The `source_hash` of a job: the fields this worker reads plus the target
 * locales, so an unchanged republish is skipped but adding a locale is not.
 */
export function sourceHash(source: Record<string, any>, spec: TypeSpec, locales: readonly string[]): string {
  const payload = JSON.stringify({ fields: pickFields(source, spec), locales: [...locales].sort() });
  return createHash('sha256').update(payload).digest('hex');
}
