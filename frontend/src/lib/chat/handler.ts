import Anthropic from "@anthropic-ai/sdk";
import { MAX_SOURCES, type ChatSource } from "./client.ts";
import { CHAT_BETAS, EFFORT, MAX_API_CALLS, MAX_TOKENS, type ChatClient } from "./config.ts";
import {
  countHits,
  selectSources,
  sourcesOf,
  UNKNOWN_TOOL_RESULT,
  UNREACHABLE_RESULT,
  type KnowledgeBase,
  type ToolOutcome,
} from "./knowledge.ts";
import type { ChatCallRecord, ChatLogger, ChatToolLogger } from "./log.ts";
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
 *   sources  { sources: [{ title, url, authority, lastVerifiedAt,
 *              verificationStatus }] }
 *                                    — #26: source cards for the answer, built
 *                                       from the knowledge-base tool results
 *                                       (official content only). Sent once,
 *                                       right before `done`, and only when
 *                                       tools returned something.
 * The browser (lib/chat/client.ts, #28) ignores unknown types.
 *
 * With a knowledge base (#26, MCP_URL + MCP_TOKEN) one answer can take several
 * API calls: tool_use → run the tools over MCP → send the results back, until
 * the model answers, at most MAX_API_CALLS calls. All of it is one SSE stream.
 * Failures BEFORE the first event are plain JSON with a real HTTP status
 * instead, since an SSE response has already committed to 200. The #29 ones:
 *   429 { error: "rate_limited", retryable: true } + Retry-After (seconds) —
 *       "too many questions right now, try again in a moment"; never permanent.
 *   429 { error: "conversation_limit", retryable: false } — the conversation's
 *       token budget is spent; the UI offers a new conversation (new
 *       conversationId), not a retry.
 *   403 { error: "forbidden_origin" } — posted from another site's page.
 * And the #26 one:
 *   503 { error: "unavailable", retryable: true } — MCP is configured but its
 *       tool list cannot be fetched (and none is cached). Nothing is sent to
 *       the API: an answer without the knowledge base would not be grounded.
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
  /**
   * #26: the knowledge base, or null when MCP is not configured — then the
   * request carries no tools and everything is as before #26.
   */
  knowledge?: () => KnowledgeBase | null;
  /** #26: one metadata line per tool call (beslutslogg #20). */
  logTool?: ChatToolLogger;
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

/**
 * The request body sent to the API. Exported for tests.
 *
 * `tools` is the knowledge base's list (#26), already sorted; empty = no
 * `tools` field at all, i.e. the request is byte-identical to before #26.
 */
export function buildParams(
  model: string,
  turns: ChatTurn[],
  context: ChatContext = {},
  tools: Anthropic.Beta.BetaTool[] = [],
): Anthropic.Beta.MessageCreateParamsStreaming {
  const messages: Anthropic.Beta.BetaMessageParam[] = turns.map((t) => ({ role: t.role, content: t.content }));
  // Per-request context (#27) as a trailing system message, after the last
  // user turn: the cached prefix (tools + system) stays byte-identical.
  const ctx = contextMessage(context);
  if (ctx) messages.push(ctx);
  return {
    model,
    max_tokens: MAX_TOKENS,
    // Thinking is left at the model default (adaptive); depth is steered by
    // effort. Turning thinking off can make the model write a tool call as
    // visible text instead of calling it — the call never runs, no error (#26).
    output_config: { effort: EFFORT },
    betas: CHAT_BETAS,
    fallbacks: "default",
    // Tools render before system, so the list must be deterministic: any
    // change to it invalidates the whole cache. The breakpoint on the system
    // block caches tools and system prompt together.
    ...(tools.length > 0 ? { tools } : {}),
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

  // #26: the knowledge base's tools, when MCP is configured. If it is
  // configured but cannot be reached at all, fail visibly before spending a
  // token — never quietly answer without it as if the answer were grounded.
  const knowledge = deps.knowledge?.() ?? null;
  let tools: Anthropic.Beta.BetaTool[] = [];
  if (knowledge) {
    try {
      tools = await knowledge.tools(request.signal);
    } catch (err) {
      if (request.signal.aborted) {
        deps.log({ ...base, outcome: "client_aborted", latencyMs: now() - started });
        return json(499, { error: "aborted", retryable: false }, cookie);
      }
      deps.log({ ...base, outcome: "knowledge_unavailable", latencyMs: now() - started, ...errorFields(err) });
      return json(503, { error: "unavailable", retryable: true }, cookie);
    }
  }
  const toolNames = new Set(tools.map((t) => t.name));
  const usingTools = knowledge !== null && tools.length > 0;
  const logTool = deps.logTool ?? (() => {});

  const params = buildParams(model, parsed.value.messages, { locale: parsed.value.locale, country: parsed.value.country }, tools);
  // The conversation as sent; tool rounds are appended to it, never edited
  // (thinking blocks must go back unchanged, and appending keeps the cache).
  const messages = [...params.messages];
  let apiCalls = 1;
  let toolCalls = 0;
  let toolCapReached = false;
  const toolFields = () => (usingTools ? { apiCalls, toolCalls, toolCapReached } : {});

  // The stream is lazy; nothing has been sent until the first next().
  let stream = client.beta.messages.stream({ ...params, messages: [...messages] }, { signal: request.signal });
  let events = stream[Symbol.asyncIterator]();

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
  // Stops in-flight tool calls when the browser goes away.
  const toolAbort = new AbortController();
  const toolSignal = AbortSignal.any([request.signal, toolAbort.signal]);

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

      // Sources for the `sources` event, and the answer text to see which
      // links it cites — both in memory for this request only, never logged.
      const collected: { tool: string; sources: ChatSource[] }[] = [];
      let answer = "";

      const runTool = async (use: Anthropic.Beta.BetaToolUseBlock): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
        toolCalls++;
        const callStarted = now();
        if (!knowledge || !toolNames.has(use.name)) {
          logTool({ tool: "unknown", status: "error", hits: null, latencyMs: 0 });
          return { type: "tool_result", tool_use_id: use.id, content: UNKNOWN_TOOL_RESULT, is_error: true };
        }
        let outcome: ToolOutcome;
        try {
          outcome = await knowledge.call(use.name, use.input, toolSignal);
        } catch (err) {
          if (toolSignal.aborted) throw err;
          outcome = { content: UNREACHABLE_RESULT, isError: true };
        }
        logTool({
          tool: use.name,
          status: outcome.isError ? "error" : "ok",
          hits: outcome.isError ? null : countHits(outcome.data),
          latencyMs: now() - callStarted,
        });
        if (!outcome.isError) collected.push({ tool: use.name, sources: sourcesOf(outcome.data) });
        return {
          type: "tool_result",
          tool_use_id: use.id,
          content: outcome.content,
          ...(outcome.isError ? { is_error: true } : {}),
        };
      };

      let ttftMs: number | undefined;
      try {
        let next = first;
        let fallback = false;
        let servedModel: string | undefined;
        let requestId: string | null | undefined;
        const totals = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };
        let message: Anthropic.Beta.BetaMessage;
        // Text after a tool round starts a new paragraph; a resumed pause_turn
        // continues where it stopped.
        let afterTools = false;

        for (;;) {
          let separated = !afterTools || answer === "";
          while (!next.done) {
            const event = next.value;
            if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
              ttftMs ??= now() - started;
              if (!separated) {
                send({ type: "text", text: "\n\n" });
                answer += "\n\n";
                separated = true;
              }
              send({ type: "text", text: event.delta.text });
              answer += event.delta.text;
            }
            next = await events.next();
          }

          message = await stream.finalMessage();
          requestId = stream.request_id;
          servedModel = message.model;
          if ((message.usage.iterations ?? []).some((i) => i.type === "fallback_message")) fallback = true;
          totals.inputTokens += message.usage.input_tokens;
          totals.outputTokens += message.usage.output_tokens;
          totals.cacheReadInputTokens += message.usage.cache_read_input_tokens ?? 0;
          totals.cacheCreationInputTokens += message.usage.cache_creation_input_tokens ?? 0;

          // stop_reason on EVERY round: a paused or tool-calling turn that is
          // not continued looks exactly like a finished answer (#26 finding A).
          const stop = message.stop_reason;
          if (!usingTools || closed || apiCalls >= MAX_API_CALLS) break;
          if (stop === "tool_use") {
            const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
            if (uses.length === 0) break;
            messages.push({ role: "assistant", content: message.content });
            // All results of one turn in ONE user message, in call order.
            const results = await Promise.all(uses.map(runTool));
            messages.push({ role: "user", content: results });
            afterTools = true;
          } else if (stop === "pause_turn") {
            // Send the paused turn back as is; the API resumes it. No invented
            // "continue" user turn — it would stay in the history.
            messages.push({ role: "assistant", content: message.content });
            afterTools = false;
          } else {
            break;
          }
          if (closed) break;

          apiCalls++;
          // The last allowed call may not call tools: the model answers from
          // what it has, instead of the chain stopping silently mid-way.
          const last = apiCalls >= MAX_API_CALLS;
          if (last) toolCapReached = true;
          stream = client.beta.messages.stream(
            { ...params, messages: [...messages], ...(last ? { tool_choice: { type: "none" as const } } : {}) },
            { signal: request.signal },
          );
          events = stream[Symbol.asyncIterator]();
          next = await events.next();
        }

        // stop_reason first, content second: a refusal is an HTTP 200 with
        // empty or partial content, and must not reach the user as an answer.
        const stopReason = message.stop_reason;
        const usage = {
          inputTokens: totals.inputTokens,
          outputTokens: totals.outputTokens,
          cacheReadInputTokens: totals.cacheReadInputTokens,
          cacheCreationInputTokens: totals.cacheCreationInputTokens,
        };
        const record = {
          ...base,
          servedModel,
          fallback,
          latencyMs: now() - started,
          ttftMs,
          stopReason,
          ...usage,
          requestId,
          promptTokens: promptTokens(usage),
          // Every tool call of the answer, summed over all rounds (#26); 0 without tools.
          toolCalls,
          ...toolFields(),
        };

        // Charged on actual usage, summed over every call of the answer: a
        // refusal before any output costs (almost) nothing, one mid-answer
        // costs what was streamed, a tool chain costs all its rounds.
        const budgetExhausted =
          protection && budgetKey ? protection.charge(budgetKey, budgetTokens(usage), now()) <= 0 : false;
        const ended = budgetExhausted ? { conversationEnded: true } : {};

        if (closed) {
          deps.log({ ...record, outcome: "client_aborted", budgetExhausted });
        } else if (stopReason === "refusal") {
          const refusalCategory = message.stop_details?.category ?? null;
          send({ type: "refusal", ...ended });
          deps.log({ ...record, outcome: "refusal", refusalCategory, budgetExhausted });
          deps.stats?.("refusal", refusalCategory ?? "unknown");
        } else if ((stopReason === "tool_use" || stopReason === "pause_turn") && answer.trim() === "") {
          // Only reachable if the cap is hit on a paused turn: say so instead
          // of ending in an empty bubble.
          send({ type: "error", code: "error", retryable: true });
          deps.log({ ...record, outcome: "upstream_error", budgetExhausted });
        } else {
          const sources = selectSources(collected, answer, MAX_SOURCES);
          if (sources.length > 0) send({ type: "sources", sources });
          const truncated = stopReason === "max_tokens" || stopReason === "tool_use" || stopReason === "pause_turn";
          send({ type: "done", stopReason, truncated, ...ended });
          deps.log({ ...record, outcome: truncated ? "max_tokens" : "completed", budgetExhausted });
        }
      } catch (err) {
        if (isAbort(err, request) || closed || toolSignal.aborted) {
          deps.log({ ...base, outcome: "client_aborted", latencyMs: now() - started, ttftMs, ...toolFields() });
        } else {
          // Mid-stream: the status is already 200, so the failure is an event.
          const c = classifyError(err);
          send({ type: "error", code: c.code, retryable: c.retryable });
          deps.log({
            ...base,
            outcome: "upstream_error",
            latencyMs: now() - started,
            ttftMs,
            ...errorFields(err),
            ...toolFields(),
          });
        }
      } finally {
        close();
      }
    },
    cancel() {
      // The browser went away: stop paying for tokens nobody will read.
      closed = true;
      toolAbort.abort();
      stream.abort();
    },
  });

  return new Response(body, { status: 200, headers: { ...SSE_HEADERS, ...cookie } });
}
