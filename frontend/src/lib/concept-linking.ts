import type { BlockNode, Concept } from "@/types";

/**
 * Inline concept marks (#32).
 *
 * Known concepts that occur in body text become a small disclosure explaining
 * the term (ConceptTooltip). The recognition runs on the server, on Strapi's
 * `blocks` tree, before anything is rendered — never on an HTML string and
 * never on the DOM afterwards. Working on nodes means headings, links and code
 * can be skipped by type, nothing is ever parsed as markup, and the result is
 * cached together with the page.
 *
 * A mark is encoded as a `link` node whose url starts with CONCEPT_MARK_PREFIX.
 * Links are the only inline node type the blocks format has besides text, and
 * the renderer (ContentBlocks) turns exactly these back into a ConceptTooltip.
 * The node is created here, so it never carries editor-supplied markup.
 */
export const CONCEPT_MARK_PREFIX = "concept-mark:";

/** The fields recognition needs; fetched once per page (getLinkableConcepts). */
export type LinkableConcept = Pick<Concept, "slug" | "term" | "shortDefinition"> & {
  aliases?: unknown;
};

/** What a rendered mark needs. Serialisable: it crosses into a client component. */
export type ConceptTip = {
  term: string;
  shortDefinition: string;
  href: string;
};

/**
 * Block types whose text is never marked. A mark inside a heading or a link
 * would compete with the navigation already there; code is literal.
 */
const SKIPPED_TYPES = new Set(["heading", "link", "code", "image"]);

/**
 * "A letter, digit or combining mark". Used instead of `\b`, which only knows
 * ASCII word characters and so finds word boundaries in the middle of Arabic,
 * Persian or Tigrinya words — and inside Swedish words with å/ä/ö.
 */
const WORD_CHAR = "[\\p{L}\\p{N}\\p{M}]";

/** `concept.aliases` is a json field: accept only a flat list of strings. */
export function normaliseAliases(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === "string" && v.trim() !== "");
  }
  if (typeof value === "string" && value.trim() !== "") return [value];
  return [];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A phrase as a pattern; any run of whitespace in the text matches its spaces. */
function phrasePattern(phrase: string): string {
  return phrase.trim().split(/\s+/u).map(escapeRegExp).join("[\\s\\u00a0]+");
}

/**
 * Marks the first markable occurrence of each concept across one page.
 *
 * Matching rules, decided on purpose:
 * - `term` and every localized alias are candidates; the longest is tried
 *   first, so `mobilt bankid` wins over `bankid` at the same position.
 * - Whole words only, case-insensitive. `bankid` is not found inside
 *   `bankidkort`: Swedish compounds are productive and a mark inside one would
 *   explain a term that is not what the reader sees. The same rule keeps
 *   Arabic and Persian affixed forms and inflected forms (`personnumret`)
 *   unmarked — a missed mark costs less than a wrong one. Editors who want an
 *   inflected or compound form recognised add it to `aliases` for that locale.
 * - One mark per concept per page, at the first occurrence in markable text.
 *   An occurrence in a heading or link does not use it up, so a term that
 *   appears in a heading is still marked further down.
 *
 * Call `link()` for each blocks field in the order the page renders them; the
 * instance carries which concepts are already marked.
 */
export class ConceptLinker {
  private readonly pattern: RegExp | null;
  /** Capture group i (1-based) belongs to slugs[i - 1]. */
  private readonly slugs: string[] = [];
  private readonly bySlug = new Map<string, LinkableConcept>();
  private readonly seen = new Set<string>();

  constructor(concepts: LinkableConcept[], options: { exclude?: string[] } = {}) {
    const exclude = new Set(options.exclude ?? []);
    const candidates: { phrase: string; slug: string }[] = [];
    const phrases = new Set<string>();

    for (const concept of concepts) {
      // A concept without a definition would open an empty panel.
      if (!concept.slug || !concept.shortDefinition || exclude.has(concept.slug)) continue;
      this.bySlug.set(concept.slug, concept);
      for (const phrase of [concept.term, ...normaliseAliases(concept.aliases)]) {
        const key = phrase?.trim().toLowerCase();
        // The same phrase on two concepts: the first one keeps it.
        if (!key || phrases.has(key)) continue;
        phrases.add(key);
        candidates.push({ phrase: phrase.trim(), slug: concept.slug });
      }
    }

    candidates.sort((a, b) => b.phrase.length - a.phrase.length);
    this.slugs = candidates.map((c) => c.slug);
    this.pattern = candidates.length
      ? new RegExp(
          `(?<!${WORD_CHAR})(?:${candidates.map((c) => `(${phrasePattern(c.phrase)})`).join("|")})(?!${WORD_CHAR})`,
          "giu"
        )
      : null;
  }

  /** Returns a copy of `blocks` with marks added; the input is not modified. */
  link<T extends BlockNode[] | undefined>(blocks: T): T {
    if (!this.pattern || !Array.isArray(blocks)) return blocks;
    return blocks.map((block) => this.node(block)) as T;
  }

  /** Concepts that received a mark, for ContentBlocks to render them. */
  tips(href: (slug: string) => string): Record<string, ConceptTip> {
    const tips: Record<string, ConceptTip> = {};
    for (const slug of this.seen) {
      const concept = this.bySlug.get(slug);
      if (!concept) continue;
      tips[slug] = { term: concept.term, shortDefinition: concept.shortDefinition, href: href(slug) };
    }
    return tips;
  }

  private node(node: BlockNode): BlockNode {
    if (SKIPPED_TYPES.has(node.type) || !Array.isArray(node.children)) return node;
    return {
      ...node,
      children: node.children.flatMap((child) =>
        child.type === "text" ? this.text(child) : [this.node(child)]
      ),
    };
  }

  private text(node: BlockNode): BlockNode[] {
    const text = node.text;
    if (typeof text !== "string" || !text || node.code || !this.pattern) return [node];

    const out: BlockNode[] = [];
    let cursor = 0;
    for (const match of text.matchAll(this.pattern)) {
      const group = match.findIndex((value, i) => i > 0 && value !== undefined);
      const slug = this.slugs[group - 1];
      if (!slug || this.seen.has(slug)) continue;
      this.seen.add(slug);

      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (start > cursor) out.push({ ...node, text: text.slice(cursor, start) });
      out.push({
        type: "link",
        url: `${CONCEPT_MARK_PREFIX}${slug}`,
        // Keep bold/italic on the marked words.
        children: [{ ...node, text: match[0] }],
      });
      cursor = end;
    }

    if (cursor === 0) return [node];
    if (cursor < text.length) out.push({ ...node, text: text.slice(cursor) });
    return out;
  }
}
