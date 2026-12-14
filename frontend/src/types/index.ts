// Strapi response types
export interface StrapiResponse<T> {
  data: T;
  meta: {
    pagination?: {
      page: number;
      pageSize: number;
      pageCount: number;
      total: number;
    };
  };
}

export interface StrapiImage {
  id: number;
  url: string;
  alternativeText: string | null;
  width: number;
  height: number;
  formats?: {
    thumbnail?: StrapiImageFormat;
    small?: StrapiImageFormat;
    medium?: StrapiImageFormat;
    large?: StrapiImageFormat;
  };
}

export interface StrapiImageFormat {
  url: string;
  width: number;
  height: number;
}

// Content types
export interface Country {
  id: number;
  documentId: string;
  name: string;
  code: string;
  defaultLocale: string;
  contentLocales?: string[];
  /** Not localized: the same numbers on every language version. */
  emergencyNumbers?: EmergencyNumber[];
  /** Urgent notice for this country only (#79); localized. */
  emergencyBanner?: EmergencyBanner | null;
  isActive?: boolean;
  locale: string;
}

export interface EmergencyNumber {
  id: number;
  label: string;
  number: string;
  description?: string | null;
  availability?: string | null;
}

export interface Office {
  id: number;
  label?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  openingHours?: string;
  notes?: string;
}

export interface Authority {
  id: number;
  documentId: string;
  name: string;
  slug: string;
  country?: Country;
  type?: "government" | "municipality" | "bank" | "ngo" | "healthcare";
  whatTheyDo?: BlockNode[];
  website?: string;
  phone?: string;
  interpreterAvailable?: boolean;
  languagesSupported?: string[];
  bookingRequired?: boolean;
  offices?: Office[];
  provenance?: Provenance;
  /** This locale's version is a machine translation (#16). Per locale, unlike provenance. */
  machineTranslated?: boolean;
  /** A human has checked this locale's version against the Swedish (#16). Per locale. */
  humanReviewed?: boolean;
  locale: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
}

export interface Concept {
  id: number;
  documentId: string;
  term: string;
  slug: string;
  country?: Country;
  shortDefinition: string;
  explanation?: BlockNode[];
  whyYouNeedIt?: BlockNode[];
  aliases?: string[];
  relatedConcepts?: Concept[];
  provenance?: Provenance;
  /** This locale's version is a machine translation (#16). Per locale, unlike provenance. */
  machineTranslated?: boolean;
  /** A human has checked this locale's version against the Swedish (#16). Per locale. */
  humanReviewed?: boolean;
  locale: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
}

export type VerificationStatus =
  | "verified"
  | "needs-review"
  | "community"
  | "machine-draft";

export interface Provenance {
  id: number;
  sourceAuthority?: Authority;
  sourceUrl?: string;
  /** When a HUMAN last checked this. Never written by an automated job. */
  lastVerifiedAt?: string;
  verifiedBy?: string;
  verificationStatus: VerificationStatus;
  legalDisclaimer?: string;
}

export type ModerationStatus = "pending" | "approved" | "rejected";

/**
 * A tip from a signed-in user (#35). Only PUBLISHED tips reach the frontend —
 * publication is the moderator's act. `provenance.verificationStatus` is always
 * `community`. The contributor is never part of the public shape: Strapi marks
 * `submittedByUserId` and `moderationNote` private, so they are not in API
 * responses at all.
 */
export interface CommunityTip {
  id: number;
  documentId: string;
  body: string;
  relatedStepKey?: string | null;
  submittedLocale?: string | null;
  moderationStatus?: ModerationStatus;
  helpfulCount?: number;
  provenance?: Provenance;
  locale: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
}

export interface RequiredDocument {
  id: number;
  label: string;
  description?: string;
  whereToGetIt?: string;
}

export interface GuideStep {
  id: number;
  key: string;
  title: string;
  description?: BlockNode[];
  authority?: Authority;
  requiredDocuments?: RequiredDocument[];
  /** `key` values of steps in the same guide that must be done first. */
  prerequisiteSteps?: string[];
  estimatedTime?: string;
  cost?: string;
  actionUrl?: string;
  warningNote?: string;
}

export interface Guide {
  id: number;
  documentId: string;
  title: string;
  slug: string;
  summary: string;
  country?: Country;
  category?: Category;
  /** Localized (beslutslogg 29): this locale's own steps, same keys as sv. */
  steps?: GuideStep[];
  /**
   * Set by getGuideBySlug, not by Strapi: the locale `steps` are written in.
   * The default locale when this version has no steps of its own.
   */
  stepsLocale?: string;
  prerequisites?: Guide[];
  estimatedTotalTime?: string;
  provenance?: Provenance;
  /** This locale's version is a machine translation (#16). Per locale, unlike provenance. */
  machineTranslated?: boolean;
  /** A human has checked this locale's version against the Swedish (#16). Per locale. */
  humanReviewed?: boolean;
  locale: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
}

export interface Article {
  id: number;
  documentId: string;
  title: string;
  slug: string;
  summary: string;
  content: BlockNode[];
  featuredImage?: StrapiImage;
  category?: Category;
  country?: Country;
  tags?: Tag[];
  relatedArticles?: Article[];
  difficulty?: "beginner" | "intermediate" | "advanced";
  estimatedReadTime?: number;
  sourceUrl?: string;
  sourceOrganization?: string;
  isFeatured?: boolean;
  seo?: SEO;
  provenance?: Provenance;
  /** This locale's version is a machine translation (#16). Per locale, unlike provenance. */
  machineTranslated?: boolean;
  /** A human has checked this locale's version against the Swedish (#16). Per locale. */
  humanReviewed?: boolean;
  locale: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
}

export interface Category {
  id: number;
  documentId: string;
  name: string;
  slug: string;
  description?: string;
  icon?: string;
  color?: string;
  featuredImage?: StrapiImage;
  articles?: Article[];
  sortOrder?: number;
  /** Hierarchy is structural, not linguistic — the same on every locale. */
  parent?: Category;
  children?: Category[];
  locale: string;
}

export interface Tag {
  id: number;
  documentId: string;
  name: string;
  slug: string;
  articles?: Article[];
  locale: string;
}

export interface FAQ {
  id: number;
  documentId: string;
  question: string;
  answer: BlockNode[];
  category?: Category;
  /** Optional (#79): none means the default country. */
  country?: Country | null;
  sortOrder?: number;
  locale: string;
}

export interface Homepage {
  id: number;
  heroTitle: string;
  heroSubtitle: string;
  heroImage?: StrapiImage;
  featuredArticles?: Article[];
  emergencyBanner?: EmergencyBanner;
}

// Components
export interface SEO {
  metaTitle?: string;
  metaDescription?: string;
  ogImage?: StrapiImage;
}

export interface EmergencyBanner {
  isActive: boolean;
  message: string;
  linkUrl?: string;
  linkText?: string;
}

// Strapi Blocks types (simplified)
export type BlockNode = {
  type: string;
  children?: BlockNode[];
  text?: string;
  [key: string]: unknown;
};

// Search types

/**
 * What a search hit is (#20). Mirrors backend/src/search/documents.ts — every
 * content type shares one Meilisearch index and is told apart by this field.
 * `community-tip` (#36): approved, published tips only; always
 * verificationStatus `community`.
 */
export type SearchContentType =
  | "article"
  | "guide"
  | "step"
  | "concept"
  | "authority"
  | "faq"
  | "community-tip";

export const SEARCH_CONTENT_TYPES: readonly SearchContentType[] = [
  "article",
  "guide",
  "step",
  "concept",
  "authority",
  "faq",
  "community-tip",
];

export interface SearchResult {
  /** Unique across content types — use this, not `id`, as a React key. */
  _meilisearch_id: string;
  id: number | string;
  documentId: string;
  contentType: SearchContentType;
  title: string;
  summary: string;
  slug: string | null;
  category?: string | null;
  country?: string | null;
  locale: string;
  /** Null when the content has no provenance — never read that as verified. */
  verificationStatus?: VerificationStatus | null;
  /**
   * An unreviewed machine translation of this locale (#16). Absent on hits
   * indexed before the field existed — reads as not machine translated until
   * the entry is next published.
   */
  machineTranslated?: boolean;
  /** Step hits only: the guide they belong to and their stable key (#7). */
  guideTitle?: string;
  stepKey?: string;
  stepNumber?: number;
  _formatted?: {
    title?: string;
    summary?: string;
  };
}

export interface SearchResponse {
  hits: SearchResult[];
  query: string;
  processingTimeMs: number;
  estimatedTotalHits: number;
}

// User/Auth types
/** A saved article, guide or concept (#33), keyed on Strapi documentId. */
export interface SavedItem {
  itemType: "article" | "guide" | "concept";
  documentId: string;
  createdAt: string;
}
