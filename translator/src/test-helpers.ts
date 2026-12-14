import { Writable } from 'node:stream';
import pino from 'pino';
import type { Config } from './config';
import type { Links, Unit } from './content';

/** A guide-like article with headings, two list kinds, nesting, bold, a link and code. */
export const ARTICLE: Record<string, any> = {
  documentId: 'doc1',
  title: 'Så söker du asyl',
  summary: 'En kort översikt.',
  slug: 'sa-soker-du-asyl',
  sourceUrl: 'https://www.migrationsverket.se/asyl',
  sourceOrganization: 'Migrationsverket',
  machineTranslated: false,
  humanReviewed: false,
  provenance: { lastVerifiedAt: '2026-01-01' },
  category: { id: 1 },
  content: [
    { type: 'heading', level: 2, children: [{ type: 'text', text: 'Vem kan söka' }] },
    {
      type: 'paragraph',
      children: [
        { type: 'text', text: 'Kontakta ' },
        { type: 'text', text: 'Migrationsverket', bold: true },
        { type: 'text', text: ' via ' },
        { type: 'link', url: 'https://www.migrationsverket.se/', children: [{ type: 'text', text: 'Migrationsverkets webbplats' }] },
        { type: 'text', text: '.' },
      ],
    },
    {
      type: 'list',
      format: 'ordered',
      children: [
        { type: 'list-item', children: [{ type: 'text', text: 'Första steget' }] },
        {
          type: 'list',
          format: 'unordered',
          children: [{ type: 'list-item', children: [{ type: 'text', text: 'Nästlad punkt' }] }],
        },
      ],
    },
    {
      type: 'list',
      format: 'unordered',
      children: [
        {
          type: 'list-item',
          children: [
            { type: 'text', text: 'Ta med kortet ' },
            { type: 'text', text: 'LMA-123', code: true },
          ],
        },
      ],
    },
    { type: 'code', children: [{ type: 'text', text: 'npm run build' }] },
    { type: 'paragraph', children: [{ type: 'text', text: '   ' }] },
  ],
};

/** Links that fill no relation and find no document in the target locale. */
export const NO_LINKS: Links = { locale: 'en', fill: new Set(), exists: () => false };

/**
 * A published sv guide as the worker reads it (populated): three steps — one
 * with an authority and two required documents, one with a prerequisite and a
 * link in its description, one with no optional text — plus relations.
 */
export const GUIDE: Record<string, any> = {
  id: 7,
  documentId: 'guide1',
  title: 'Skaffa personnummer',
  summary: 'Så får du ett personnummer.',
  estimatedTotalTime: '2–8 veckor',
  slug: 'skaffa-personnummer',
  machineTranslated: false,
  humanReviewed: false,
  country: { id: 1, documentId: 'countrySE' },
  category: { id: 2, documentId: 'catID' },
  prerequisites: [{ id: 3, documentId: 'guidePre' }],
  steps: [
    {
      id: 11,
      key: 'boka-besok',
      title: 'Boka ett besök',
      description: [{ type: 'paragraph', children: [{ type: 'text', text: 'Boka tid hos Skatteverket.' }] }],
      warningNote: 'Gå inte utan bokning.',
      estimatedTime: '1 dag',
      cost: null,
      authority: { id: 5, documentId: 'authSKV' },
      prerequisiteSteps: [],
      actionUrl: 'https://www.skatteverket.se/boka',
      requiredDocuments: [
        { id: 21, label: 'Pass', description: 'Giltigt pass.', whereToGetIt: null },
        { id: 22, label: 'Uppehållstillståndskort', description: null, whereToGetIt: 'Migrationsverket' },
      ],
    },
    {
      id: 12,
      key: 'ga-till-kontoret',
      title: 'Gå till kontoret',
      description: [
        {
          type: 'paragraph',
          children: [
            { type: 'text', text: 'Hitta ' },
            { type: 'link', url: 'https://www.skatteverket.se/kontor', children: [{ type: 'text', text: 'närmaste kontor' }] },
            { type: 'text', text: '.' },
          ],
        },
      ],
      warningNote: null,
      estimatedTime: '2 timmar',
      cost: 'Gratis',
      authority: { id: 6, documentId: 'authMissing' },
      prerequisiteSteps: ['boka-besok'],
      actionUrl: null,
      requiredDocuments: [],
    },
    {
      id: 13,
      key: 'vanta-pa-beslut',
      title: 'Vänta på beslut',
      description: null,
      warningNote: null,
      estimatedTime: null,
      cost: null,
      authority: null,
      prerequisiteSteps: ['ga-till-kontoret'],
      actionUrl: null,
      requiredDocuments: [],
    },
  ],
};

/** A deterministic "translation": EN[...] around each trimmed part. */
export function fakeTranslate(units: readonly Unit[], tag = 'EN'): Map<number, string[]> {
  return new Map(units.map((u) => [u.id, u.parts.map((p) => `${tag}[${p.trim()}]`)]));
}

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    TRANSLATOR_DRY_RUN: false,
    ANTHROPIC_API_KEY: 'sk-test',
    TRANSLATOR_MODEL: 'claude-sonnet-5-5',
    TRANSLATOR_EFFORT: 'low',
    TRANSLATOR_MAX_TOKENS: 16000,
    TRANSLATOR_TARGET_LOCALES: ['en'],
    TRANSLATOR_MAX_JOBS: 25,
    TRANSLATOR_MAX_ATTEMPTS: 3,
    TRANSLATOR_CLAIM_LEASE_MINUTES: 30,
    TRANSLATOR_BATCH_LEASE_HOURS: 26,
    STRAPI_URL: 'http://strapi:1337',
    STRAPI_API_TOKEN: 'strapi-token',
    TRANSLATOR_DATABASE_URL: undefined,
    DATABASE_HOST: 'localhost',
    DATABASE_PORT: 5432,
    DATABASE_NAME: 'asylguiden',
    DATABASE_USERNAME: 'u',
    DATABASE_PASSWORD: 'p',
    DATABASE_SSL: false,
    LOG_LEVEL: 'info',
    ...overrides,
  };
}

/** A pino logger that keeps every line in memory. */
export function captureLogger(): { logger: pino.Logger; lines: () => string[] } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(chunk.toString());
      cb();
    },
  });
  return { logger: pino({ level: 'debug' }, stream), lines: () => chunks.join('').split('\n').filter(Boolean) };
}
