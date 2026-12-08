// Strapi v5 rich text block types

export interface TextNode {
  type: 'text';
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  code?: boolean;
}

export interface LinkNode {
  type: 'link';
  url: string;
  children: TextNode[];
}

export type InlineNode = TextNode | LinkNode;

export interface HeadingBlock {
  type: 'heading';
  level: 1 | 2 | 3 | 4 | 5 | 6;
  children: InlineNode[];
}

export interface ParagraphBlock {
  type: 'paragraph';
  children: InlineNode[];
}

export interface ListItemBlock {
  type: 'list-item';
  children: InlineNode[];
}

export interface ListBlock {
  type: 'list';
  format: 'ordered' | 'unordered';
  children: ListItemBlock[];
}

export interface CodeBlock {
  type: 'code';
  children: TextNode[];
}

export type StrapiBlock =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | CodeBlock;

// Strapi Article payload for create/update
export interface ArticlePayload {
  title: string;
  // Optional here, but required by Strapi. upsertArticle derives it from the
  // title when a collector does not set one, so no collector has to remember.
  slug?: string;
  // Defaults to sv in upsertArticle. Collectors emit Swedish prose, and leaving
  // this unset filed every article under Strapi's default locale instead.
  locale?: string;
  summary: string;
  content: StrapiBlock[];
  sourceUrl: string;
  sourceOrganization: string;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  publishedAt: string | null; // null = draft
}

// Strapi API response for a single article
export interface StrapiArticle {
  id: number;
  documentId: string;
  title: string;
  slug: string;
  summary: string;
  content: StrapiBlock[];
  sourceUrl: string | null;
  sourceOrganization: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// Strapi REST API list response
export interface StrapiListResponse<T> {
  data: T[];
  meta: {
    pagination: {
      page: number;
      pageSize: number;
      pageCount: number;
      total: number;
    };
  };
}

export interface StrapiSingleResponse<T> {
  data: T;
  meta: Record<string, unknown>;
}

// Freshness monitor (#17) — the review-item routes in backend/src/api/review-item.

export type SourceOutcome =
  | 'unchanged'
  | 'changed'
  | 'unreachable'
  | 'disallowed'
  | 'excluded'
  | 'first-seen';

/** One monitored source URL from `GET /api/review-items/sources`. */
export interface FreshnessSource {
  /** The stored sourceUrl, exactly as written — also the source-check key. */
  url: string;
  /** Hash of the baseline text, or null before the first successful fetch. */
  hash: string | null;
  /** Baseline normalised text to compare against. */
  text: string | null;
}

/** Body of `POST /api/review-items/source-result`. */
export interface SourceResultPayload {
  url: string;
  kind: 'html-page' | 'dataset-api' | 'unmonitorable';
  outcome: SourceOutcome;
  reason: string;
  httpStatus?: number;
  hash?: string;
  text?: string;
}

// Guide drafts (#14) — api::guide.guide with guide.step and shared.provenance.

export interface GuideStepPayload {
  /** Stable within the guide; referenced by prerequisiteSteps. */
  key: string;
  title: string;
  description: StrapiBlock[];
  /** authority documentId */
  authority?: string;
  actionUrl?: string;
  requiredDocuments: { label: string }[];
  prerequisiteSteps: string[];
}

/**
 * A machine-extracted guide draft. Always written as a draft (`status=draft`
 * on the request, never `published`), always `machine-draft`, never with
 * lastVerifiedAt/verifiedBy — those mean a human checked it.
 */
export interface GuidePayload {
  title: string;
  slug: string;
  summary: string;
  /** country documentId — required by the guide type. */
  country: string;
  /** category documentId */
  category?: string;
  /** Extracted, not translated: the Swedish source itself. */
  machineTranslated: false;
  steps: GuideStepPayload[];
  provenance: {
    verificationStatus: 'machine-draft';
    sourceUrl: string;
    /** authority documentId */
    sourceAuthority?: string;
  };
}

/** The fields the guide writer reads back from Strapi. */
export interface StrapiGuideRow {
  documentId: string;
  publishedAt?: string | null;
  provenance?: { verificationStatus?: string | null } | null;
}
