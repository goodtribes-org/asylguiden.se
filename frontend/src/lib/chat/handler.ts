import Anthropic from "@anthropic-ai/sdk";
import { CHAT_BETAS, EFFORT, MAX_TOKENS, type ChatClient } from "./config.ts";
import type { ChatCallRecord, ChatLogger } from "./log.ts";
import { budgetTokens, type ChatProtection } from "./protection.ts";
import { MAX_REQUEST_BYTES, parseChatRequest, type ChatTurn } from "./request.ts";
import type { ChatStatRecorder } from "./stats.ts";
import { contextMessage, systemBlocks, type ChatContext } from "./system-prompt.ts";
import { emergencyTopic } from "./topics.ts";

/**
 * The /api/chat handler (#25), framework-free (Web Request → Response) so it
 * can be tested with a mocked SDK; `app/api/chat/route.ts` only wires it up.
 *
 * Wire format to the browser: Server-Sent Events, one JSON object per `data:`
 * line. The `type` field is one of
 *   text     { text }                 — a piece of the answer, in order
 *   done     { stopReason, truncated, conversationEnded? }
 *                                     — the answer is complete (truncated = hit
 *                                       max_tokens). conversationEnded: true when
 *                                       this answer used up the conversation's
 *                                       token budget (#29): show it, then say the
 *                                       conversation is over and offer to start a
 *                                       new one.
 *   refusal  { conversationEnded? }   — the model (and every fallback) declined;
 *                                       discard any partial text and show the UI's
 *                                       own message (#28). Per #27 it must be a
 *                                       helpful redirect (legal routes, where to
 *                                       get advice, 112 in an emergency), never
 *                                       silence — the prompt cannot prevent a
 *                                       classifier refusal, so this is where that
 *                                       guardrail lives.
 *   error    { code, retryable }      — failed after the stream opened
 * The browser (lib/chat/client.ts, #28) ignores unknown types, and already
 * renders a `sources` event ({ sources: [{ title, url, authority,
 * lastVerifiedAt, verificationStatus }] }) as source cards — the shape
 * proposed for #26 to send; this route does not send it yet.
 * Failures BEFORE the first event are plain JSON with a real HTTP status
 * instead, since an SSE response has already committed to 200. The #29 ones:
 *   429 { error: "rate_limited", retryable: true } + Retry-After (seconds) —
 *       "too many questions right now, try again in a moment"; never permanent.
 *   429 { error: "conversation_limit", retryable: false } — the conversation's
 *       token budget is spent; the UI offers a new conversation (new
 *       conversationId), not a retry.
 *   403 { error: "forbidden_origin" } — posted from another site's page.
 */

export interface ChatDeps {
  /** null when no API key is configured → 503. */
  getClient: () => ChatClient | null;
  model: () => string;
  log: ChatLogger;
  /** #29: origin check, rate limits and the per-conversation token budget. */
  protection?: ChatProtection;
  /** #29: anonymous counts of refusals and emergency-topic messages. */
  stats?: ChatStatRecorder;
  now?: () => number;
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  // no-transform stops intermediaries from buffering or compressing the stream.
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

function json(status: number, body: Record<string, unknown>, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export interface ClassifiedError {
  /** HTTP status for the browser, used when the stream has not opened yet. */
  status: number;
  code: "misconfigured" | "rejected" | "busy" | "unavailable" | "timeout" | "error";
  retryable: boolean;
}

/**
 * Map an SDK error to what the browser is told — by the SDK's typed classes,
 * most specific first, never by matching message text. A bad key or missing
 * permission is OUR misconfiguration and must not look like a passing hiccup.
 */
export function classifyError(err: unknown): ClassifiedError {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return { status: 503, code: "misconfigured", retryable: false };
  }
  if (err instanceof Anthropic.RateLimitError) {
    return { status: 503, code: "busy", retryable: true };
  }
  if (err instanceof Anthropic.InternalServerError) {
    // 5xx, including 529 overloaded.
    return { status: 503, code: "unavailable", retryable: true };
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return { status: 504, code: "timeout", retryable: true };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return { status: 503, code: "unavailable", retryable: true };
  }
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.UnprocessableEntityError) {
    // We built a request the API refused — a bug on our side, retrying won't help.
    return { status: 502, code: "rejected", retryable: false };
  }
  if (err instanceof Anthropic.APIError) {
    return { status: 502, code: "error", retryable: false };
  }
  return { status: 500, code: "error", retryable: false };
}

/**
 * Stable names for the log. `constructor.name` is minified in the production
 * build ("e"), so the classes are named here, most specific first.
 */
const ERROR_NAMES: [abstract new (...args: never[]) => unknown, string][] = [
  [Anthropic.AuthenticationError, "AuthenticationError"],
  [Anthropic.PermissionDeniedError, "PermissionDeniedError"],
  [Anthropic.RateLimitError, "RateLimitError"],
  [Anthropic.BadRequestError, "BadRequestError"],
  [Anthropic.UnprocessableEntityError, "UnprocessableEntityError"],
  [Anthropic.NotFoundError, "NotFoundError"],
  [Anthropic.InternalServerError, "InternalServerError"],
  [Anthropic.APIUserAbortError, "APIUserAbortError"],
  [Anthropic.APIConnectionTimeoutError, "APIConnectionTimeoutError"],
  [Anthropic.APIConnectionError, "APIConnectionError"],
  [Anthropic.APIError, "APIError"],
];

/** Error class + status + request id for the log. Never the message. */
function errorFields(err: unknown): Pick<ChatCallRecord, "errorClass" | "errorStatus" | "requestId"> {
  const errorClass = ERROR_NAMES.find(([cls]) => err instanceof cls)?.[1] ?? (err instanceof Error ? "Error" : typeof err);
  if (err instanceof Anthropic.APIError) {
    return { errorClass, errorStatus: err.status, requestId: err.requestID };
  }
  return { errorClass };
}

/**
 * The whole prompt (#39): `input_tokens` is only what came after the last cache
 * breakpoint, so a well-cached call looks almost free if it is read alone.
 */
export function promptTokens(usage: {
  inputTokens: number;
  cacheReadInputTokens?: number | null;
  cacheCreationInputTokens?: number | null;
}): number {
  return usage.inputTokens + (usage.cacheReadInputTokens ?? 0) + (usage.cacheCreationInputTokens ?? 0);
}

const TOOL_CALL_BLOCKS = new Set(["tool_use", "server_tool_use", "mcp_tool_use"]);

/** Tool calls in the answer, counted by block type only — the input is never read. */
export function countToolCalls(content: readonly { type: string }[]): number {
  return content.filter((block) => TOOL_CALL_BLOCKS.has(block.type)).length;
}

function isAbort(err: unknown, request: Request): boolean {
  return err instanceof Anthropic.APIUserAbortError || request.signal.aborted;
}

/** The request body sent to the API. Exported for tests and for #26 to extend. */
export function buildParams(
  model: string,
  turns: ChatTurn[],
  context: ChatContext = {},
): Anthropic.Beta.MessageCreateParamsStreaming {
  const messages: Anthropic.Beta.BetaMessageParam[] = turns.map((t) => ({ role: t.role, content: t.content }));
  // Per-request context (#27) as a trailing system message, after the last
  // user turn: the cached prefix (tools + system) stays byte-identical.
  const ctx = contextMessage(context);
  if (ctx) messages.push(ctx);
  return {
    model,
    max_tokens: MAX_TOKENS,
    // Thinking is left at the model default (adaptive); depth is steered by effort.
    output_config: { effort: EFFORT },
    betas: CHAT_BETAS,
    fallbacks: "default",
    // #26 adds mcp_servers + tools here. Keep that list deterministic: tools
    // render before system, so any change to it invalidates the whole cache.
    system: systemBlocks(),
    // History goes after the cache breakpoint, so growing it never invalidates
    // the cached prefix; the per-request context message ends it.
    messages,
    stream: true,
  };
}

export async function handleChat(request: Request, deps: ChatDeps): Promise<Response> {
  const now = deps.now ?? Date.now;

  const client = deps.getClient();
  if (!client) {
    // No key configured (the default until ops adds one): the feature is off.
    return json(503, { error: "unavailable", retryable: false });
  }

  const model = deps.model();
  const protection = deps.protection;
  const admission = protection?.admit(request, now());
  // A new browser gets its session cookie even when refused, so its retry is
  // counted as a session rather than as yet another cookieless request.
  const cookie: Record<string, string> =
    admission?.newSession && admission.sessionId && protection
      ? { "Set-Cookie": protection.sessionCookie(admission.sessionId, request) }
      : {};
  if (admission && !admission.ok) {
    deps.log({ model, outcome: "limited", limit: admission.limit, latencyMs: 0 });
    if (admission.status === 403) return json(403, { error: admission.code, retryable: false });
    return json(
      429,
      { error: admission.code, retryable: true },
      { "Retry-After": String(admission.retryAfterSec ?? 60), ...cookie },
    );
  }

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_REQUEST_BYTES) {
    return json(413, { error: "too_large", retryable: false }, cookie);
  }
  const parsed = parseChatRequest(await request.text());
  if (!parsed.ok) {
    return json(parsed.status, { error: parsed.code, retryable: false }, cookie);
  }

  const turns = parsed.value.messages.length;
  const base = { model, turns };

  // In-memory budget key. Session + conversation, so "start a new conversation"
  // gets a fresh budget while the session rate limit still bounds the total.
  const budgetKey = admission?.ok ? `${admission.sessionId}:${parsed.value.conversationId ?? "-"}` : null;
  if (protection && budgetKey && protection.remaining(budgetKey, now()) <= 0) {
    deps.log({ ...base, outcome: "limited", limit: "conversation_budget", latencyMs: 0 });
    return json(429, { error: "conversation_limit", retryable: false }, cookie);
  }

  // Anonymous statistics (#29): the latest user turn is matched in memory and
  // only a topic name leaves this line.
  if (deps.stats) {
    const topic = emergencyTopic(parsed.value.messages[turns - 1].content);
    if (topic) deps.stats("emergency_topic", topic);
  }

  const started = now();

  // The stream is lazy; nothing has been sent until the first next().
  const stream = client.beta.messages.stream(
    buildParams(model, parsed.value.messages, { locale: parsed.value.locale, country: parsed.value.country }),
    { signal: request.signal },
  );
  const events = stream[Symbol.asyncIterator]();

  // Wait for the first event so a failure before any output can still get a
  // real HTTP status (401 key, 429, 5xx, network) instead of a 200 stream.
  let first: IteratorResult<Anthropic.Beta.BetaRawMessageStreamEvent>;
  try {
    first = await events.next();
  } catch (err) {
    if (isAbort(err, request)) {
      deps.log({ ...base, outcome: "client_aborted", latencyMs: now() - started });
      return json(499, { error: "aborted", retryable: false }, cookie);
    }
    const c = classifyError(err);
    deps.log({ ...base, outcome: "upstream_error", latencyMs: now() - started, ...errorFields(err) });
    return json(c.status, { error: c.code, retryable: c.retryable }, cookie);
  }

  const encoder = new TextEncoder();
  let closed = false;

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed by a cancel
        }
      };

      let ttftMs: number | undefined;
      try {
        let next = first;
        while (!next.done) {
          const event = next.value;
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            ttftMs ??= now() - started;
            send({ type: "text", text: event.delta.text });
          }
          next = await events.next();
        }

        const message = await stream.finalMessage();
        // stop_reason first, content second: a refusal is an HTTP 200 with
        // empty or partial content, and must not reach the user as an answer.
        const stopReason = message.stop_reason;
        const fallback = (message.usage.iterations ?? []).some((i) => i.type === "fallback_message");
        const usage = {
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
          cacheReadInputTokens: message.usage.cache_read_input_tokens,
          cacheCreationInputTokens: message.usage.cache_creation_input_tokens,
        };
        const record = {
          ...base,
          servedModel: message.model,
          fallback,
          latencyMs: now() - started,
          ttftMs,
          stopReason,
          ...usage,
          promptTokens: promptTokens(usage),
          toolCalls: countToolCalls(message.content),
          requestId: stream.request_id,
        };

        // Charged on actual usage: a refusal before any output costs
        // (almost) nothing, one mid-answer costs what was streamed.
        const budgetExhausted =
          protection && budgetKey ? protection.charge(budgetKey, budgetTokens(usage), now()) <= 0 : false;
        const ended = budgetExhausted ? { conversationEnded: true } : {};

        if (stopReason === "refusal") {
          const refusalCategory = message.stop_details?.category ?? null;
          send({ type: "refusal", ...ended });
          deps.log({ ...record, outcome: "refusal", refusalCategory, budgetExhausted });
          deps.stats?.("refusal", refusalCategory ?? "unknown");
        } else {
          const truncated = stopReason === "max_tokens";
          send({ type: "done", stopReason, truncated, ...ended });
          deps.log({ ...record, outcome: truncated ? "max_tokens" : "completed", budgetExhausted });
        }
      } catch (err) {
        if (isAbort(err, request) || closed) {
          deps.log({ ...base, outcome: "client_aborted", latencyMs: now() - started, ttftMs });
        } else {
          // Mid-stream: the status is already 200, so the failure is an event.
          const c = classifyError(err);
          send({ type: "error", code: c.code, retryable: c.retryable });
          deps.log({ ...base, outcome: "upstream_error", latencyMs: now() - started, ttftMs, ...errorFields(err) });
        }
      } finally {
        close();
      }
    },
    cancel() {
      // The browser went away: stop paying for tokens nobody will read.
      closed = true;
      stream.abort();
    },
  });

  return new Response(body, { status: 200, headers: { ...SSE_HEADERS, ...cookie } });
}
