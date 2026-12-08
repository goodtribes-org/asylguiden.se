import pino, { type DestinationStream, type Logger } from 'pino';
import { DEFAULT_LOCALE, LOCALES } from './tools/shared';

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: 'mcp' },
      // Defence in depth: these never belong in a log line.
      redact: { paths: ['req.headers.authorization', 'authorization', 'token'], remove: true },
    },
    destination,
  );
}

/**
 * One structured line per tool call (#22, #39).
 *
 * Deliberately NO tool arguments: a user's question can itself be sensitive
 * (deportation, an ongoing case, a personal identity number) — beslutslogg #20.
 * The one exception is `locale`, and only as a member of the closed LOCALES set
 * (beslutslogg #22): a zero-hit rate that rises in Arabic while Swedish is
 * unchanged is a translation gap, and a combined figure hides it. The type
 * below is the whole contract — there is no field to put query text in.
 *
 * Field names are shared with the chat (`[chat]`) and collector logs:
 * `event`, `latencyMs`, `hits`, `locale`. `hits: 0` with `status: 'ok'` is
 * the zero-hit signal (#39, #41).
 */
export interface ToolCallLogEntry {
  tool: string;
  status: 'ok' | 'error';
  hits: number | null;
  /** The answer language asked for, `sv` when none was; null when unreadable. */
  locale: string | null;
  latencyMs: number;
}

export function logToolCall(logger: Logger, entry: ToolCallLogEntry): void {
  const { tool, status, hits, locale, latencyMs } = entry;
  logger.info({ event: 'tool_call', tool, status, hits, locale, latencyMs }, 'tool call');
}

/**
 * The tool's `locale` argument if it is one of LOCALES, the tools' default
 * when it is absent, and null for anything else — so nothing the caller typed
 * can reach the log through this field.
 */
export function localeOf(args: unknown[]): string | null {
  const first = args[0];
  if (typeof first !== 'object' || first === null) return null;
  const value = (first as { locale?: unknown }).locale;
  if (value === undefined) return DEFAULT_LOCALE;
  return (LOCALES as readonly unknown[]).includes(value) ? (value as string) : null;
}

/**
 * Wrap a tool handler so every call is timed and logged. `countHits` reads the
 * hit count from the handler's result; the arguments are passed through to the
 * handler and never reach the logger. Errors are logged by status only (the
 * message may echo the query) and re-thrown.
 */
export function instrumentTool<A extends unknown[], R>(
  logger: Logger,
  tool: string,
  handler: (...args: A) => Promise<R>,
  countHits: (result: R) => number | null = () => null,
): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const started = performance.now();
    const locale = localeOf(args);
    try {
      const result = await handler(...args);
      logToolCall(logger, { tool, status: 'ok', hits: countHits(result), locale, latencyMs: elapsed(started) });
      return result;
    } catch (err) {
      logToolCall(logger, { tool, status: 'error', hits: null, locale, latencyMs: elapsed(started) });
      throw err;
    }
  };
}

function elapsed(started: number): number {
  return Math.round(performance.now() - started);
}
