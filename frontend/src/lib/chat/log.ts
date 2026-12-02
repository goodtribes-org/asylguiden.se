/**
 * Per-call log line for /api/chat (#25).
 *
 * METADATA ONLY. What may be logged about the conversation itself is #29's
 * decision, and logs cannot be unpublished, so until then this logs no message
 * text, no history, no system prompt and no SDK error message (an upstream
 * error message can quote the request). The record type is a closed set of
 * numbers and enums so text cannot slip in by accident.
 */

export type ChatOutcome =
  | "completed"
  | "refusal"
  | "max_tokens"
  | "client_aborted"
  | "upstream_error";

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
  /** Number of turns sent — a count, not the turns. */
  turns: number;
  errorClass?: string;
  errorStatus?: number;
  requestId?: string | null;
}

export type ChatLogger = (record: ChatCallRecord) => void;

export const logChatCall: ChatLogger = (record) => {
  const line = JSON.stringify({ event: "chat_call", ...record });
  if (record.outcome === "upstream_error") console.error(`[chat] ${line}`);
  else console.info(`[chat] ${line}`);
};
