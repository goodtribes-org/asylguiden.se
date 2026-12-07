import type Anthropic from "@anthropic-ai/sdk";

/**
 * SEAM for #27 — the system prompt and guardrails are owned there, not here.
 *
 * This is deliberately a placeholder, not a draft of the real prompt: #27
 * writes, comments and tests the wording (citations, no legal advice,
 * emergency numbers from data, …). Replace SYSTEM_PROMPT wholesale.
 *
 * Rules that already bind whoever fills this in:
 * - The text is FROZEN. Prompt caching is a prefix match: a date, user id,
 *   locale or session id interpolated here gives zero cache hits without any
 *   error. Context that varies per request goes in a mid-conversation
 *   `{ role: "system" }` message after the history, never in this block.
 * - Below the model's minimum cacheable length the cache_control marker is
 *   silently ignored; `cache_read_input_tokens` stays 0 until #27's prompt is in.
 */
export const SYSTEM_PROMPT = [
  "You are the chat assistant on asylguiden.se, a guide for people seeking asylum and refugees in Sweden.",
  "Reply in the language the user writes in.",
].join("\n");

/**
 * The `system` field. The cache breakpoint sits on the last system block, so
 * tools (#26, rendered before system) and the system prompt are cached
 * together and the growing history after it never invalidates them.
 */
export function systemBlocks(): Anthropic.Beta.BetaTextBlockParam[] {
  return [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }];
}
