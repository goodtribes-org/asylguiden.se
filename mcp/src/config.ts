import { z } from 'zod';

/**
 * Environment for the MCP server.
 *
 * Read-only is a property of the credentials, not a convention in the code:
 * STRAPI_API_TOKEN must be a Strapi "read-only" API token and MEILI_SEARCH_KEY a
 * Meilisearch search key — never a full-access token or the master key. Then even
 * a future bug cannot change content.
 */
const configSchema = z.object({
  // One or more server-to-server bearer tokens, comma-separated (one per consumer,
  // so each gets its own rate-limit bucket). Read from a secret, never from git.
  MCP_AUTH_TOKEN: z
    .string({ error: 'MCP_AUTH_TOKEN is required' })
    .min(1, 'MCP_AUTH_TOKEN is required')
    .transform((v) => v.split(',').map((t) => t.trim()).filter(Boolean))
    .refine((tokens) => tokens.length > 0, 'MCP_AUTH_TOKEN is required')
    .refine((tokens) => tokens.every((t) => t.length >= 32), 'each MCP_AUTH_TOKEN must be at least 32 characters'),
  STRAPI_URL: z.string().url().default('http://strapi:1337'),
  STRAPI_API_TOKEN: z.string({ error: 'STRAPI_API_TOKEN (read-only) is required' }).min(1, 'STRAPI_API_TOKEN (read-only) is required'),
  MEILI_HOST: z.string().url().default('http://meilisearch:7700'),
  MEILI_SEARCH_KEY: z.string({ error: 'MEILI_SEARCH_KEY (search key, not the master key) is required' }).min(1, 'MEILI_SEARCH_KEY (search key, not the master key) is required'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  // Requests per token per window. In-memory per process: with N replicas the
  // effective limit is N x this value (accepted for a single-replica internal service).
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(60),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
});

export type Config = z.infer<typeof configSchema>;

export function parseConfig(env: NodeJS.ProcessEnv): Config {
  return configSchema.parse(env);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    // Only field names and messages — never the values, some of which are secrets.
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    console.error('Invalid configuration:', issues);
    process.exit(1);
  }
  return result.data;
}
