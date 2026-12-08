/**
 * Tests for the knowledge-base tool loop in /api/chat (#26). The SDK client and
 * the knowledge base are both mocked: no network, no key, no MCP server.
 * (The loop was also run against the real `mcp/` server — see the PR.)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import { MAX_API_CALLS, type ChatClient } from "./config.ts";
import { buildParams, handleChat, type ChatDeps } from "./handler.ts";
import { UNKNOWN_TOOL_RESULT, UNREACHABLE_RESULT, type KnowledgeBase, type ToolOutcome } from "./knowledge.ts";
import type { ChatCallRecord, ChatToolCallRecord } from "./log.ts";
import { logChatCall, logChatToolCall } from "./log.ts";

type StreamEvent = Anthropic.Beta.BetaRawMessageStreamEvent;
type Block = Record<string, unknown>;

/** One scripted API call: the text it streams and how it ends. */
interface Round {
  text?: string[];
  /** Extra blocks after the text, e.g. tool_use. */
  blocks?: Block[];
  stop: string;
  fail?: unknown;
}

const toolUse = (id: string, name: string, input: Record<string, unknown>): Block => ({
  type: "tool_use",
  id,
  name,
  input,
});

function scriptedClient(rounds: Round[]) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          // Deep copy: what was SENT, even if the caller mutates arrays later.
          calls.push(JSON.parse(JSON.stringify(params)));
          const round = rounds[Math.min(calls.length - 1, rounds.length - 1)];
          const text = round.text ?? [];
          async function* gen(): AsyncGenerator<StreamEvent> {
            if (round.fail) throw round.fail;
            yield { type: "message_start", message: {} } as StreamEvent;
            for (const t of text) {
              yield { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } } as StreamEvent;
            }
            yield { type: "message_stop" } as StreamEvent;
          }
          return {
            request_id: `req_${calls.length}`,
            [Symbol.asyncIterator]: gen,
            abort() {},
            async finalMessage() {
              return {
                model: params.model,
                stop_reason: round.stop,
                stop_details: round.stop === "refusal" ? { type: "refusal", category: "cyber" } : null,
                content: [
                  { type: "thinking", thinking: "", signature: "sig" },
                  ...(text.length ? [{ type: "text", text: text.join("") }] : []),
                  ...(round.blocks ?? []),
                ],
                usage: {
                  input_tokens: 100,
                  output_tokens: 10,
                  cache_read_input_tokens: 50,
                  cache_creation_input_tokens: 5,
                  iterations: null,
                },
              };
            },
          };
        },
      },
    },
  };
  return { client: client as unknown as ChatClient, calls };
}

const SCHEMA = { type: "object" as const, properties: { query: { type: "string" } } };
const TOOLS: Anthropic.Beta.BetaTool[] = [
  { name: "explain_concept", description: "e", input_schema: SCHEMA },
  { name: "get_guide", description: "g", input_schema: SCHEMA },
  { name: "search_knowledge", description: "s", input_schema: SCHEMA },
];

const GUIDE = {
  found: true,
  title: "Skaffa personnummer",
  link: "/sv/se/guides/skaffa-personnummer",
  provenance: {
    provenanceType: "official",
    verificationStatus: "needs-review",
    trustLabel: "Needs checking",
    sourceUrl: "https://www.skatteverket.se/",
    sourceAuthority: "Skatteverket",
    lastVerifiedAt: null,
  },
};
const SEARCH = { official: [GUIDE, { ...GUIDE, title: "Other", link: "/sv/se/articles/other" }], community: [] };

function fakeKnowledge(opts: { toolsFail?: boolean; callFail?: boolean } = {}) {
  const calls: { name: string; input: unknown }[] = [];
  const kb: KnowledgeBase = {
    async tools() {
      if (opts.toolsFail) throw new Error("connect ECONNREFUSED asylguiden-mcp:3100");
      return TOOLS;
    },
    async call(name, input): Promise<ToolOutcome> {
      calls.push({ name, input });
      if (opts.callFail) throw new Error("socket hang up");
      const data = name === "search_knowledge" ? SEARCH : GUIDE;
      return { content: JSON.stringify(data), isError: false, data };
    },
  };
  return { kb, calls };
}

function setup(rounds: Round[], kbOpts: Parameters<typeof fakeKnowledge>[0] = {}, withKb = true) {
  const { client, calls } = scriptedClient(rounds);
  const knowledge = fakeKnowledge(kbOpts);
  const logs: ChatCallRecord[] = [];
  const toolLogs: ChatToolCallRecord[] = [];
  const deps: ChatDeps = {
    getClient: () => client,
    model: () => "claude-test-model",
    log: (r) => logs.push(r),
    logTool: (r) => toolLogs.push(r),
    knowledge: () => (withKb ? knowledge.kb : null),
  };
  return { deps, calls, kbCalls: knowledge.calls, logs, toolLogs };
}

const QUESTION = "Hur får jag ett personnummer? UNIQUE-PHRASE-4711";
const post = () =>
  new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: QUESTION }], locale: "sv", country: "se" }),
  });

async function readEvents(res: Response): Promise<Record<string, unknown>[]> {
  const text = await res.text();
  return text
    .split("\n\n")
    .filter((c) => c.startsWith("data: "))
    .map((c) => JSON.parse(c.slice(6)));
}

type Msg = { role: string; content: unknown };

// ---------------------------------------------------------------------------

test("without a knowledge base the request has no tools, exactly as before #26", async () => {
  const { deps, calls } = setup([{ text: ["Hej"], stop: "end_turn" }], {}, false);
  const res = await handleChat(post(), deps);
  assert.deepEqual(await readEvents(res), [
    { type: "text", text: "Hej" },
    { type: "done", stopReason: "end_turn", truncated: false },
  ]);
  assert.equal(calls.length, 1);
  assert.equal("tools" in calls[0], false);
  assert.equal("tool_choice" in calls[0], false);
  assert.deepEqual(buildParams("m", [{ role: "user", content: "x" }], {}, []), buildParams("m", [{ role: "user", content: "x" }]));
});

test("tool rounds: tools run over MCP, results go back append-only, sources then done", async () => {
  const { deps, calls, kbCalls, logs, toolLogs } = setup([
    { blocks: [toolUse("tu_1", "search_knowledge", { query: QUESTION, locale: "sv" })], stop: "tool_use" },
    { blocks: [toolUse("tu_2", "get_guide", { slug: "skaffa-personnummer" })], stop: "tool_use" },
    { text: ["Enligt Skatteverket ", "(/sv/se/guides/skaffa-personnummer)."], stop: "end_turn" },
  ]);
  const res = await handleChat(post(), deps);
  const events = await readEvents(res);

  assert.deepEqual(events, [
    { type: "text", text: "Enligt Skatteverket " },
    { type: "text", text: "(/sv/se/guides/skaffa-personnummer)." },
    {
      type: "sources",
      sources: [
        {
          title: "Skaffa personnummer",
          url: "/sv/se/guides/skaffa-personnummer",
          authority: "Skatteverket",
          lastVerifiedAt: null,
          verificationStatus: "needs-review",
        },
      ],
    },
    { type: "done", stopReason: "end_turn", truncated: false },
  ]);

  // The MCP server got the model's arguments as is.
  assert.deepEqual(kbCalls.map((c) => c.name), ["search_knowledge", "get_guide"]);

  assert.equal(calls.length, 3);
  // Same tools, same bytes, on every call: the cached prefix holds.
  for (const call of calls) assert.equal(JSON.stringify(call.tools), JSON.stringify(TOOLS));
  assert.equal(JSON.stringify(calls[0].system), JSON.stringify(calls[2].system));

  // Append-only: each call's messages start with the previous call's messages.
  const m = calls.map((c) => c.messages as Msg[]);
  assert.deepEqual(m[1].slice(0, m[0].length), m[0]);
  assert.deepEqual(m[2].slice(0, m[1].length), m[1]);
  // Round 1 → assistant turn (thinking block passed back unchanged) + ONE user turn of tool results.
  const [assistant, results] = m[1].slice(m[0].length);
  assert.equal(assistant.role, "assistant");
  assert.equal((assistant.content as Block[])[0].type, "thinking");
  assert.equal((assistant.content as Block[])[0].signature, "sig");
  assert.equal(results.role, "user");
  assert.deepEqual(
    (results.content as Block[]).map((b) => [b.type, b.tool_use_id, b.is_error]),
    [["tool_result", "tu_1", undefined]],
  );
  // No invented user text turn anywhere.
  const userTexts = m[2].filter((x) => x.role === "user" && typeof x.content === "string");
  assert.equal(userTexts.length, 1);

  // Logs: metadata, summed usage, tool name/hits/latency — never the arguments.
  assert.equal(logs.length, 1);
  assert.equal(logs[0].outcome, "completed");
  assert.equal(logs[0].apiCalls, 3);
  assert.equal(logs[0].toolCalls, 2);
  assert.equal(logs[0].toolCapReached, false);
  assert.equal(logs[0].inputTokens, 300);
  assert.equal(logs[0].cacheReadInputTokens, 150);
  assert.deepEqual(
    toolLogs.map((t) => [t.tool, t.status, t.hits]),
    [
      ["search_knowledge", "ok", 2],
      ["get_guide", "ok", 1],
    ],
  );
  assert.ok(toolLogs.every((t) => typeof t.latencyMs === "number"));
});

test("nothing from the question or the tool arguments reaches the log output", async () => {
  const lines: string[] = [];
  const saved = { info: console.info, error: console.error };
  console.info = (...a: unknown[]) => void lines.push(a.join(" "));
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    const { deps } = setup([
      { blocks: [toolUse("tu_1", "search_knowledge", { query: QUESTION })], stop: "tool_use" },
      { text: ["Svar"], stop: "end_turn" },
    ]);
    const res = await handleChat(post(), { ...deps, log: logChatCall, logTool: logChatToolCall });
    await res.text();
  } finally {
    console.info = saved.info;
    console.error = saved.error;
  }
  assert.ok(lines.some((l) => l.includes('"event":"chat_tool_call"') && l.includes('"tool":"search_knowledge"')));
  assert.ok(lines.some((l) => l.includes('"event":"chat_call"') && l.includes('"toolCalls":1')));
  assert.ok(lines.every((l) => !l.includes("UNIQUE-PHRASE-4711") && !l.includes("personnummer")));
});

test("parallel tool calls: all results in one user message, in call order", async () => {
  const { deps, calls } = setup([
    {
      blocks: [toolUse("a", "get_guide", { slug: "x" }), toolUse("b", "explain_concept", { term: "BankID" })],
      stop: "tool_use",
    },
    { text: ["ok"], stop: "end_turn" },
  ]);
  await (await handleChat(post(), deps)).text();
  const last = (calls[1].messages as Msg[]).at(-1)!;
  assert.equal(last.role, "user");
  assert.deepEqual((last.content as Block[]).map((b) => b.tool_use_id), ["a", "b"]);
});

test("pause_turn is resumed by sending the assistant turn back — no extra user turn", async () => {
  const { deps, calls } = setup([
    { text: ["Del ett"], stop: "pause_turn" },
    { text: [" del två."], stop: "end_turn" },
  ]);
  const events = await readEvents(await handleChat(post(), deps));
  assert.deepEqual(
    events.filter((e) => e.type === "text").map((e) => e.text),
    ["Del ett", " del två."],
  );
  assert.equal(events.at(-1)!.type, "done");
  assert.equal(calls.length, 2);
  const m0 = calls[0].messages as Msg[];
  const m1 = calls[1].messages as Msg[];
  assert.equal(m1.length, m0.length + 1);
  assert.equal(m1.at(-1)!.role, "assistant");
});

test("the round cap: the last allowed call forbids tools, so the chain ends in an answer", async () => {
  const { deps, calls, logs } = setup([
    { blocks: [toolUse("t", "search_knowledge", { query: "q" })], stop: "tool_use" },
    { blocks: [toolUse("t", "search_knowledge", { query: "q" })], stop: "tool_use" },
    { blocks: [toolUse("t", "search_knowledge", { query: "q" })], stop: "tool_use" },
    { blocks: [toolUse("t", "search_knowledge", { query: "q" })], stop: "tool_use" },
    { blocks: [toolUse("t", "search_knowledge", { query: "q" })], stop: "tool_use" },
    { text: ["Det här vet jag."], stop: "end_turn" },
  ]);
  const events = await readEvents(await handleChat(post(), deps));
  assert.equal(calls.length, MAX_API_CALLS);
  for (const call of calls.slice(0, -1)) assert.equal("tool_choice" in call, false);
  assert.deepEqual(calls.at(-1)!.tool_choice, { type: "none" });
  assert.equal(events.at(-1)!.type, "done");
  assert.equal(logs[0].toolCapReached, true);
  assert.equal(logs[0].apiCalls, MAX_API_CALLS);
});

test("a failing tool call goes back as an error result, not as silence", async () => {
  const { deps, calls, toolLogs } = setup(
    [
      { blocks: [toolUse("t", "search_knowledge", { query: "q" })], stop: "tool_use" },
      { text: ["Kunskapsbasen går inte att nå just nu."], stop: "end_turn" },
    ],
    { callFail: true },
  );
  const events = await readEvents(await handleChat(post(), deps));
  const result = ((calls[1].messages as Msg[]).at(-1)!.content as Block[])[0];
  assert.equal(result.is_error, true);
  assert.equal(result.content, UNREACHABLE_RESULT);
  assert.ok(!JSON.stringify(calls[1]).includes("ECONNREFUSED") && !JSON.stringify(calls[1]).includes("hang up"));
  assert.deepEqual(toolLogs.map((t) => [t.status, t.hits]), [["error", null]]);
  assert.equal(events.some((e) => e.type === "sources"), false);
});

test("an invented tool name is refused without calling the MCP server", async () => {
  const { deps, calls, kbCalls, toolLogs } = setup([
    { blocks: [toolUse("t", "delete_everything", { all: true })], stop: "tool_use" },
    { text: ["ok"], stop: "end_turn" },
  ]);
  await (await handleChat(post(), deps)).text();
  assert.equal(kbCalls.length, 0);
  const result = ((calls[1].messages as Msg[]).at(-1)!.content as Block[])[0];
  assert.equal(result.content, UNKNOWN_TOOL_RESULT);
  assert.equal(result.is_error, true);
  assert.deepEqual(toolLogs.map((t) => t.tool), ["unknown"]);
});

test("MCP configured but unreachable: 503 before any API call", async () => {
  const { deps, calls, logs } = setup([{ text: ["never"], stop: "end_turn" }], { toolsFail: true });
  const res = await handleChat(post(), deps);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "unavailable", retryable: true });
  assert.equal(calls.length, 0);
  assert.equal(logs[0].outcome, "knowledge_unavailable");
  assert.ok(!JSON.stringify(logs).includes("ECONNREFUSED"));
});

test("a refusal after a tool round is a refusal: no sources, no partial text kept", async () => {
  const { deps } = setup([
    { blocks: [toolUse("t", "get_guide", { slug: "x" })], stop: "tool_use" },
    { text: ["Par"], stop: "refusal" },
  ]);
  const events = await readEvents(await handleChat(post(), deps));
  assert.deepEqual(events.at(-1), { type: "refusal" });
  assert.equal(events.some((e) => e.type === "sources"), false);
});

test("an API error in a later round becomes an error event", async () => {
  const { deps, logs } = setup([
    { blocks: [toolUse("t", "get_guide", { slug: "x" })], stop: "tool_use" },
    { stop: "end_turn", fail: new Error("boom") },
  ]);
  const events = await readEvents(await handleChat(post(), deps));
  assert.equal(events.at(-1)!.type, "error");
  assert.equal(logs[0].outcome, "upstream_error");
  assert.equal(logs[0].toolCalls, 1);
});

test("text after a tool round starts a new paragraph", async () => {
  const { deps } = setup([
    { text: ["Jag letar."], blocks: [toolUse("t", "get_guide", { slug: "x" })], stop: "tool_use" },
    { text: ["Svar."], stop: "end_turn" },
  ]);
  const events = await readEvents(await handleChat(post(), deps));
  assert.deepEqual(
    events.filter((e) => e.type === "text").map((e) => e.text),
    ["Jag letar.", "\n\n", "Svar."],
  );
});
