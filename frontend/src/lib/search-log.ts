import { CHAT_LOCALES } from "./chat/request.ts";

/**
 * One log line per site search (/api/search), for #39 and #41: how often a
 * search finds nothing, per language, and how long it takes.
 *
 * METADATA ONLY, under the same rule as the chat (beslutslogg #20 and #22):
 * never the query, never the category or other parameters, no IP, no session.
 * `locale` is logged only as a member of the site's closed set. `hits` is the
 * total after the shorter-query fallback (#88), so `hits: 0` is a search that
 * found nothing at all — the same zero-hit definition as the MCP `tool_call`
 * line. The search box searches as you type, so the rate includes half-typed
 * words: compare it over time, not against a target.
 */
export interface SearchCallRecord {
  outcome: "ok" | "error";
  locale: string | null;
  hits: number | null;
  page: number;
  latencyMs: number;
  errorClass?: string;
}

const LOCALES: readonly string[] = CHAT_LOCALES;

/** A locale as it may be logged: a site locale, or null. Exported for tests. */
export function logLocale(value: string | null | undefined): string | null {
  return value && LOCALES.includes(value) ? value : null;
}

/** Known fields only, built from numbers and closed sets. Exported for tests. */
export function searchLogLine(record: SearchCallRecord): string {
  const line: Record<string, unknown> = {
    event: "search_call",
    outcome: record.outcome,
    locale: logLocale(record.locale),
    hits: typeof record.hits === "number" ? record.hits : null,
    page: record.page,
    latencyMs: record.latencyMs,
  };
  if (record.errorClass && /^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(record.errorClass)) {
    line.errorClass = record.errorClass;
  }
  return `[search] ${JSON.stringify(line)}`;
}

export function logSearchCall(record: SearchCallRecord): void {
  const line = searchLogLine(record);
  if (record.outcome === "error") console.error(line);
  else console.info(line);
}
