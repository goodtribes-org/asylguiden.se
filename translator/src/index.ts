import Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { Pool } from 'pg';
import pino from 'pino';
import { loadConfig } from './config';
import { createQueue } from './queue';
import { createStrapi } from './strapi';
import { runOnce } from './worker';

/**
 * Translation worker (#15). Runs once and exits — the chart schedules it as a
 * CronJob (translator.schedule). Each run collects ended batches and submits
 * at most one new one; see worker.ts.
 */
async function main(): Promise<void> {
  const config = loadConfig();
  const logger = pino({
    level: config.LOG_LEVEL,
    base: { service: 'translator' },
    redact: { paths: ['authorization', 'token', 'apiKey'], remove: true },
  });

  const pool = new Pool(
    config.TRANSLATOR_DATABASE_URL
      ? { connectionString: config.TRANSLATOR_DATABASE_URL, max: 2 }
      : {
          host: config.DATABASE_HOST,
          port: config.DATABASE_PORT,
          database: config.DATABASE_NAME,
          user: config.DATABASE_USERNAME,
          password: config.DATABASE_PASSWORD,
          ssl: config.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
          max: 2,
        },
  );

  const runId = `translator:${hostname()}:${randomUUID().slice(0, 8)}`;
  try {
    await runOnce({
      config,
      queue: createQueue(pool),
      strapi: createStrapi(config.STRAPI_URL, config.STRAPI_API_TOKEN),
      anthropic: config.TRANSLATOR_DRY_RUN ? undefined : new Anthropic({ apiKey: config.ANTHROPIC_API_KEY }),
      logger,
      runId,
    });
  } catch (error) {
    // Class and status only: an SDK or pg error message can echo a request.
    const e = error as { name?: string; status?: number; code?: string };
    logger.error({ event: 'run_failed', error: e?.name, status: e?.status, code: e?.code }, 'translator run failed');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void main();
