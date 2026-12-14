import { Writable } from 'node:stream';
import pino from 'pino';
import type { Config } from './config';
import type { Unit } from './content';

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
