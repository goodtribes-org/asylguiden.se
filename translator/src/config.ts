import { z } from 'zod';

/**
 * Environment for the translation worker (#15).
 *
 * Secrets (ANTHROPIC_API_KEY, STRAPI_API_TOKEN, DATABASE_PASSWORD/TRANSLATOR_DATABASE_URL)
 * come from a Kubernetes Secret and are never logged — on a bad config only the
 * field names and messages are printed, never the values.
 */

/** Locales the site serves (frontend/src/i18n/routing.ts). `sv` is the source. */
export const SOURCE_LOCALE = 'sv';
export const TARGET_LOCALES = ['en', 'ar', 'fa', 'ti', 'so', 'uk'] as const;
export type TargetLocale = (typeof TARGET_LOCALES)[number];

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const configSchema = z
  .object({
    // Dry run: read the queue and Strapi, build the batch, log what WOULD be sent
    // (counts only) — no Anthropic call, no queue update, no Strapi write.
    TRANSLATOR_DRY_RUN: bool,
    ANTHROPIC_API_KEY: z.string().optional(),
    // Latest Sonnet-class model; translation with a fixed schema is not
    // reasoning-heavy, and the chat (beslutslogg 16) uses the same default.
    TRANSLATOR_MODEL: z.string().min(1).default('claude-sonnet-5-5'),
    TRANSLATOR_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('low'),
    // A shared ceiling for thinking plus the JSON answer. Sized for the longest
    // document, not the average: a truncated answer fails the whole locale.
    TRANSLATOR_MAX_TOKENS: z.coerce.number().int().min(1024).max(64000).default(16000),
    // Comma-separated. The issue's scope is the English pivot; the other site
    // locales (#16 part B) are the same job with more entries here.
    TRANSLATOR_TARGET_LOCALES: z
      .string()
      .default('en')
      .transform((v) => [...new Set(v.split(',').map((s) => s.trim()).filter(Boolean))])
      .pipe(z.array(z.enum(TARGET_LOCALES)).min(1, 'at least one target locale')),
    // Jobs claimed per run. Each becomes one request per target locale.
    TRANSLATOR_MAX_JOBS: z.coerce.number().int().min(1).max(5000).default(25),
    TRANSLATOR_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    // A claim that never reached a batch (the process died in between) is taken
    // again after this long.
    TRANSLATOR_CLAIM_LEASE_MINUTES: z.coerce.number().int().min(5).default(30),
    // A batch may take up to 24 h. A job claimed by a batch is only taken again
    // after this long, i.e. when the batch must already have ended.
    TRANSLATOR_BATCH_LEASE_HOURS: z.coerce.number().int().min(25).default(26),
    STRAPI_URL: z.string().url().default('http://localhost:1337'),
    STRAPI_API_TOKEN: z.string().min(1, 'STRAPI_API_TOKEN is required'),
    // Strapi's database (where content_jobs lives): a URL, or the parts under the
    // names the backend uses. Not DATABASE_URL — in .env that is the frontend's
    // user database, which has no content_jobs.
    TRANSLATOR_DATABASE_URL: z.string().optional(),
    DATABASE_HOST: z.string().default('localhost'),
    DATABASE_PORT: z.coerce.number().int().default(5432),
    DATABASE_NAME: z.string().default('asylguiden'),
    DATABASE_USERNAME: z.string().optional(),
    DATABASE_PASSWORD: z.string().optional(),
    DATABASE_SSL: bool,
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  })
  .superRefine((cfg, ctx) => {
    if (!cfg.TRANSLATOR_DRY_RUN && !cfg.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'ANTHROPIC_API_KEY is required unless TRANSLATOR_DRY_RUN=true',
      });
    }
    if (!cfg.TRANSLATOR_DATABASE_URL && !cfg.DATABASE_USERNAME) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_USERNAME'],
        message: 'set TRANSLATOR_DATABASE_URL or DATABASE_USERNAME/DATABASE_PASSWORD',
      });
    }
  });

export type Config = z.infer<typeof configSchema>;

export function parseConfig(env: NodeJS.ProcessEnv): Config {
  return configSchema.parse(env);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    console.error('Invalid configuration:', issues);
    process.exit(1);
  }
  return result.data;
}
