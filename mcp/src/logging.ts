import pino, { type DestinationStream, type Logger } from 'pino';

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
 * One structured line per tool call — the basis for #39.
 *
 * Deliberately NO tool arguments: a user's question can itself be sensitive
 * (deportation, an ongoing case, a personal identity number). What to log beyond
 * this is #29's data-policy decision. Adding fields later is easy; logs that were
 * already written cannot be taken back. The type below is the whole contract —
 * there is no field to put query text in.
 */
export interface ToolCallLogEntry {
  tool: string;
  status: 'ok' | 'error';
  hits: number | null;
  durationMs: number;
}

export function logToolCall(logger: Logger, entry: ToolCallLogEntry): void {
  const { tool, status, hits, durationMs } = entry;
  logger.info({ event: 'tool_call', tool, status, hits, durationMs }, 'tool call');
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
    try {
      const result = await handler(...args);
      logToolCall(logger, { tool, status: 'ok', hits: countHits(result), durationMs: elapsed(started) });
      return result;
    } catch (err) {
      logToolCall(logger, { tool, status: 'error', hits: null, durationMs: elapsed(started) });
      throw err;
    }
  };
}

function elapsed(started: number): number {
  return Math.round(performance.now() - started);
}
