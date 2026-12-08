import { Writable } from 'node:stream';
import type { Config } from './config';

export const TOKEN_A = 'a'.repeat(40);
export const TOKEN_B = 'b'.repeat(40);

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    MCP_AUTH_TOKEN: [TOKEN_A, TOKEN_B],
    STRAPI_URL: 'http://strapi:1337',
    STRAPI_API_TOKEN: 'read-only',
    MEILI_HOST: 'http://meilisearch:7700',
    MEILI_SEARCH_KEY: 'search-key',
    PORT: 0,
    LOG_LEVEL: 'info',
    RATE_LIMIT_MAX: 100,
    RATE_LIMIT_WINDOW_MS: 60_000,
    ...overrides,
  };
}

/** A pino destination that keeps every line in memory. */
export function captureStream(): { stream: Writable; lines: () => string[] } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(chunk.toString());
      cb();
    },
  });
  return { stream, lines: () => chunks.join('').split('\n').filter(Boolean) };
}
