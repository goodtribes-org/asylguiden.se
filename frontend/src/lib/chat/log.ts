import { maskPii } from "../pii.ts";

/**
 * Per-call log line for /api/chat (#25), under the logging decision of #29
 * (beslutslogg #20). What to compute from it, and where to look, is in
 * docs/ops/matvarden.md (#39).
 *
 * METADATA ONLY, and that is the policy, not a placeholder: no message text, no
 * history, no answer, no system prompt, no SDK error message (an upstream error
 * can quote the request), no IP address and no session or conversation id.
 * The record type is a closed set of numbers and enums so text cannot slip in by
 * accident; `logChatCall` additionally keeps only the known fields and passes
 * every string through the PII scrubber, as a second line of defence for
 * whatever a future change routes into a string field.
 */

export type ChatOutcome =
  | "completed"
  | "refusal"
  | "max_tokens"
  | "client_aborted"
  | "upstream_error"
  /** Refused by #29's protection before any API call. */
  | "limited"
  /** An exception escaped the handler (route.ts catch-all). */
  | "internal_error"
  /** #26: MCP is configured but its tool list could not be fetched; no API call was made. */
  | "knowledge_unavailable";

export interface ChatCallRecord {
  outcome: ChatOutcome;
  /** The model requested. */
  model: string;
  /** The model that answered, when it differs (a server-side fallback). */
  servedModel?: string;
  fallback?: boolean;
  latencyMs: number;
  /** Time to the first text delta. */
  ttftMs?: number;
  stopReason?: string | null;
  /** The refusal category, an API enum — never the explanation text. */
  refusalCategory?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number | null;
  cacheCreationInputTokens?: number | null;
  /**
   * The whole prompt: input + cache reads + cache writes (#39). `inputTokens`
   * alone is only the uncached remainder, so cost and cache-hit ratio must be
   * computed from this, never from `inputTokens`.
   */
  promptTokens?: number;
  /** Tool calls the model made in this answer, summed over all tool rounds (#26) — a count, never the arguments. */
  toolCalls?: number;
  /** Number of turns sent — a count, not the turns. Absent when the body was not read. */
  turns?: number;
  /** Which #29 limit refused the call (outcome "limited"). */
  limit?: "origin" | "session" | "ip" | "new_session" | "conversation_budget";
  /** The conversation's token budget ran out with this call. */
  budgetExhausted?: boolean;
  errorClass?: string;
  errorStatus?: number;
  requestId?: string | null;
  /** #26: API calls this answer took (1 without tools; one more per tool round). */
  apiCalls?: number;
  /** #26: the tool-round cap was reached and the last call forbade further tools. */
  toolCapReached?: boolean;
}

export type ChatLogger = (record: ChatCallRecord) => void;

const FIELDS: readonly (keyof ChatCallRecord)[] = [
  "outcome", "model", "servedModel", "fallback", "latencyMs", "ttftMs", "stopReason", "refusalCategory",
  "inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "promptTokens", "toolCalls",
  "turns", "limit",
  "budgetExhausted", "errorClass", "errorStatus", "requestId", "apiCalls", "toolCapReached",
];

/** Known fields only; strings capped and scrubbed. Exported for tests. */
export function sanitizeRecord(record: ChatCallRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of FIELDS) {
    const value: unknown = record[key];
    if (value === undefined) continue;
    if (key === "requestId" && typeof value === "string") {
      // An opaque API id: kept verbatim (it is what support asks for) but only
      // in its known shape — masking could mangle a digit run inside it.
      if (/^[A-Za-z0-9_-]{1,120}$/.test(value)) out[key] = value;
    } else if (typeof value === "string") out[key] = maskPii(value.slice(0, 120)).text;
    else if (typeof value === "number" || typeof value === "boolean" || value === null) out[key] = value;
  }
  return out;
}

export const logChatCall: ChatLogger = (record) => {
  const line = JSON.stringify({ event: "chat_call", ...sanitizeRecord(record) });
  if (
    record.outcome === "upstream_error" ||
    record.outcome === "internal_error" ||
    record.outcome === "knowledge_unavailable"
  ) {
    console.error(`[chat] ${line}`);
  } else console.info(`[chat] ${line}`);
};

/**
 * One line per knowledge-base tool call (#26 criterion 3), under the same
 * decision (beslutslogg #20): the tool's NAME, its status, the hit count and
 * the latency. Never the arguments — the model fills them with the user's own
 * words — and never the result. The MCP server logs its side of the same call
 * (`event: "tool_call"`); together they are the basis for #39.
 */
export interface ChatToolCallRecord {
  /** A tool name from the server's own list, or "unknown" for one the model invented. */
  tool: string;
  status: "ok" | "error";
  /** Hits as the MCP server counts them; null when the result had no countable shape. */
  hits: number | null;
  latencyMs: number;
}

export type ChatToolLogger = (record: ChatToolCallRecord) => void;

export function sanitizeToolRecord(record: ChatToolCallRecord): Record<string, unknown> {
  return {
    // Tool names are identifiers; anything else is not logged.
    tool: /^[A-Za-z0-9_-]{1,64}$/.test(record.tool) ? record.tool : "unknown",
    status: record.status === "ok" ? "ok" : "error",
    hits: typeof record.hits === "number" && Number.isFinite(record.hits) ? record.hits : null,
    latencyMs: typeof record.latencyMs === "number" && Number.isFinite(record.latencyMs) ? record.latencyMs : 0,
  };
}

export const logChatToolCall: ChatToolLogger = (record) => {
  console.info(`[chat] ${JSON.stringify({ event: "chat_tool_call", ...sanitizeToolRecord(record) })}`);
};
