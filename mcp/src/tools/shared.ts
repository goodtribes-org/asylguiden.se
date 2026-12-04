import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { MeiliClient, StrapiClient } from '../clients';

/** What every tool gets. Read clients only — there is nothing to write with. */
export interface ToolDeps {
  strapi: StrapiClient;
  meili: MeiliClient;
}

// Locales and the country rule mirror the frontend (i18n/routing.ts,
// lib/countries.ts). Content with no country belongs to the default one.
export const LOCALES = ['sv', 'en', 'ar', 'fa', 'ti', 'so', 'uk'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'sv';
export const DEFAULT_COUNTRY = 'se';

/**
 * Hard, server-side ceilings (#23 finding 4). Parameters can lower them, never
 * raise them: tool output lands in the chat's context window, and one oversized
 * answer can push out the guide the chat should be citing.
 */
export const LIMITS = {
  searchHitsDefault: 5,
  searchHitsMax: 8,
  excerptChars: 280,
  stepTextInGuideChars: 600,
  longTextChars: 1500,
  authorityMatches: 3,
  communityTips: 5,
  communityTipChars: 500,
  conceptPages: 10,
} as const;

export const localeInput = z
  .enum(LOCALES)
  .optional()
  .describe('Language of the answer the user needs. Default "sv". Falls back to Swedish when no translation exists.');

export const countryInput = z
  .string()
  .regex(/^[a-z]{2}$/, 'two-letter lower-case country code')
  .optional()
  .describe('Two-letter country code. Default "se" (Sweden). Call list_countries to see which countries have content.');

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

// ── Provenance ───────────────────────────────────────────────────────────────

export const VERIFICATION_STATUSES = ['verified', 'needs-review', 'community', 'machine-draft'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/**
 * The reader-facing wording of each state, identical to the site's trust
 * badge (#38, frontend `trust.*.label` in en.json), so the chat labels content
 * the same way the website does.
 */
export const TRUST_LABEL: Record<VerificationStatus, string> = {
  verified: 'Checked against the source',
  'needs-review': 'Needs checking',
  community: 'Others in the same situation say',
  'machine-draft': 'Machine-translated, not reviewed',
};

export interface Provenance {
  /**
   * `community` = written by a user (#35), never official information however
   * it was moderated. `official` = the site's own content, built from official
   * sources — whether a human has checked it is `verificationStatus`.
   */
  provenanceType: 'official' | 'community';
  verificationStatus: VerificationStatus;
  trustLabel: string;
  /** Null = no source recorded. Always null for community content. */
  sourceUrl: string | null;
  sourceAuthority: string | null;
  /** Null = never checked by a human. The key is never omitted (#10, #27). */
  lastVerifiedAt: string | null;
}

type Entity = Record<string, any> | null | undefined;

/**
 * The ONE place provenance is read (plan step 1). Every tool goes through it,
 * so no tool can forget a field: all keys are always present, missing values
 * are `null` — never omitted, never an empty string. An unknown or missing
 * status reads as `needs-review`, never as `verified` (same rule as #38).
 */
export function provenanceOf(entity: Entity, opts: { community?: boolean } = {}): Provenance {
  const p = entity?.provenance as Record<string, any> | null | undefined;
  const community = opts.community === true || p?.verificationStatus === 'community';
  const status: VerificationStatus = community ? 'community' : normalizeStatus(p?.verificationStatus);
  return {
    provenanceType: community ? 'community' : 'official',
    verificationStatus: status,
    trustLabel: TRUST_LABEL[status],
    // A user's tip has no source page; a URL there would read as a citation.
    sourceUrl: community ? null : text(p?.sourceUrl),
    sourceAuthority: community ? null : text(p?.sourceAuthority?.name),
    lastVerifiedAt: text(p?.lastVerifiedAt),
  };
}

export function normalizeStatus(value: unknown): VerificationStatus {
  return typeof value === 'string' && (VERIFICATION_STATUSES as readonly string[]).includes(value)
    ? (value as VerificationStatus)
    : 'needs-review';
}

/** Populate that brings provenance (and its authority's name) back. Strapi does not populate components by default. */
export const PROVENANCE_POPULATE = { populate: { sourceAuthority: { fields: ['name'] } } };

// ── Text ─────────────────────────────────────────────────────────────────────

/** A non-empty trimmed string, or null. Empty strings never leave a tool. */
export function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t === '' ? null : t;
}

export function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

export function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  if (typeof value === 'string' && value.trim() !== '') return [value];
  return [];
}

/**
 * Strapi `blocks` rich text to plain text, one line per block. Same rule as
 * backend/src/search/documents.ts (a separate workspace, so not imported).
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
    .map((block) =>
      block?.type === 'list' && Array.isArray(block.children) ? block.children.map(textOf).join('\n') : textOf(block),
    )
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

/** Cut to `max` characters at a word boundary, marked with an ellipsis. Null for empty text. */
export function excerpt(value: unknown, max: number): string | null {
  const t = text(typeof value === 'string' ? value.replace(/[ \t]+/g, ' ') : value);
  if (t === null || t.length <= max) return t;
  const cut = t.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/** Lower-case letters and digits only: "Bank-ID", "bank id" and "bankid" compare equal. */
export function normalizeTerm(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') : '';
}

// ── Country, locale, links ───────────────────────────────────────────────────

export function countryOf(entity: Entity): string {
  return text(entity?.country?.code) ?? DEFAULT_COUNTRY;
}

/**
 * Strapi filter for one country. For the default country, content with no
 * country (written before #6) counts as its own — the frontend's countryFilter.
 */
export function countryFilter(country: string): Record<string, unknown> {
  const own = { country: { code: { $eq: country } } };
  if (country !== DEFAULT_COUNTRY) return own;
  return { $or: [own, { country: { id: { $null: true } } }] };
}

/**
 * Site-relative link (`/sv/se/guides/…`), the same paths as the frontend's
 * search-links.ts. Relative on purpose: the public hostname is not this
 * server's business, and the chat resolves it against the site.
 */
export function sitePath(locale: string, country: string, path: string): string {
  return `/${locale}/${country}${path}`;
}

/**
 * Run a locale-dependent lookup in the requested locale, then in the default
 * one if nothing came back. Localized types only exist in the locales someone
 * has written, and "no translation" must not read as "no such thing". The
 * result says which locale it is in, so the chat knows whether it is citing a
 * translation or the source language.
 */
export async function withLocaleFallback<T>(
  locale: Locale,
  lookup: (locale: Locale) => Promise<T | null>,
): Promise<{ value: T; locale: Locale } | null> {
  const own = await lookup(locale);
  if (own !== null) return { value: own, locale };
  if (locale === DEFAULT_LOCALE) return null;
  const fallback = await lookup(DEFAULT_LOCALE);
  return fallback === null ? null : { value: fallback, locale: DEFAULT_LOCALE };
}

// ── Community tips ───────────────────────────────────────────────────────────

export interface CommunityTipView {
  text: string | null;
  stepKey: string | null;
  locale: string;
  provenance: Provenance;
}

/**
 * Published (= approved, #36) tips about a guide, newest first. Kept in a
 * separate `community` field by every caller, never mixed into official
 * content (criterion 3). Returns null, not [], when they could not be loaded,
 * so "none" and "unknown" stay apart.
 */
export async function communityTipsFor(
  strapi: StrapiClient,
  guideDocumentId: string,
  locale: string,
  stepKey?: string,
): Promise<CommunityTipView[] | null> {
  const filters: Record<string, unknown> = { relatedGuide: { documentId: { $eq: guideDocumentId } } };
  if (stepKey) filters.relatedStepKey = { $eq: stepKey };
  try {
    const res = await strapi.find('community-tips', {
      locale,
      filters,
      fields: ['body', 'relatedStepKey', 'publishedAt'],
      populate: { provenance: { fields: ['verificationStatus'] } },
      sort: ['publishedAt:desc'],
      pagination: { page: 1, pageSize: LIMITS.communityTips },
    });
    return res.data.map((tip) => ({
      text: excerpt(tip.body, LIMITS.communityTipChars),
      stepKey: text(tip.relatedStepKey),
      locale,
      provenance: provenanceOf(tip, { community: true }),
    }));
  } catch {
    return null;
  }
}

// ── Results ──────────────────────────────────────────────────────────────────

/** Compact JSON — tool results are context, not pages. */
export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}
