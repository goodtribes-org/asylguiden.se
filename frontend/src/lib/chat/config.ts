import Anthropic from "@anthropic-ai/sdk";

/**
 * Model, generation parameters and the API client for /api/chat (#25), in one
 * place. Server-side only — never import from a client component.
 *
 * The key is read from ANTHROPIC_API_KEY, never from a NEXT_PUBLIC_* variable:
 * those are inlined into the browser bundle at build time.
 */

export const DEFAULT_MODEL = "claude-sonnet-5-5";

/** The model id, from ANTHROPIC_MODEL. Read per call so a pod restart is enough to switch. */
export function chatModel(): string {
  return process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL;
}

/**
 * Shared ceiling for thinking AND answer text together. Generous so a long
 * answer is not cut mid-sentence after the model has thought, but bounded: each
 * call is paid for. A `max_tokens` stop is reported to the client as truncated.
 */
export const MAX_TOKENS = 16_000;

/**
 * Depth is steered with effort, not by turning thinking off: with thinking off
 * the model can leak internal tags into the visible answer and (relevant for
 * #26) write tool calls as text instead of calling them. `low` is the starting
 * point for chat; tune it against the #21 evaluation set.
 */
export const EFFORT = "low" as const;

/**
 * Betas the chat call sends. `server-side-fallback-2026-07-01` enables
 * `fallbacks: "default"`: a request the model's safety classifiers decline is
 * re-run on a fallback model chosen by refusal category, inside the same call
 * and on the same stream. #26 adds no beta: the chat is the MCP *client* and
 * declares the tools as ordinary tools (beslutslogg #21), so the connector beta
 * `mcp-client-2025-11-20` is not used.
 */
export const CHAT_BETAS: Anthropic.Beta.AnthropicBeta[] = ["server-side-fallback-2026-07-01"];

/**
 * The most API calls one answer may take while using knowledge-base tools
 * (#26). Each tool round is one call; the last allowed call is sent with
 * `tool_choice: none`, so the model must answer from what it has instead of
 * stopping mid-chain. A typical answer needs two or three.
 */
export const MAX_API_CALLS = 6;

/** A minimal structural type of the client, so tests can pass a mock. */
export type ChatClient = Pick<Anthropic, "beta">;

/**
 * Whether the chat is switched on, i.e. a key is configured. Read per call, at
 * request time: the image is built without the key, so this must never be
 * evaluated during a static build. Used by the chat page and by GET /api/chat
 * to show or hide the chat (#28) — it says nothing about the key itself.
 */
export function isChatConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

let cached: { key: string; client: Anthropic } | undefined;

/**
 * The client, or null when no key is configured — the route then answers 503.
 * The key is passed explicitly so the SDK never falls back to any other
 * credential source it might find in the environment.
 */
export function chatClient(): ChatClient | null {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) return null;
  if (cached?.key !== key) {
    cached = {
      key,
      // Retries cover 408/409/429/5xx and connection errors before the stream
      // opens; one is enough for an interactive request.
      client: new Anthropic({ apiKey: key, maxRetries: 1, timeout: 120_000 }),
    };
  }
  return cached.client;
}
