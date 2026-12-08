import type Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { toClaudeTools, UNREACHABLE_RESULT, type KnowledgeBase, type ToolOutcome } from "./knowledge.ts";

/**
 * The knowledge base over MCP (#26): this process is the MCP client of the
 * internal `mcp/` service (#22/#23, deployed by #24) and talks to it over
 * cluster DNS. Server-side only.
 *
 * OPTIONAL: without both MCP_URL and MCP_TOKEN `knowledgeBase()` returns null
 * and the chat runs exactly as before #26 — no tools, and the system prompt
 * makes the model say the knowledge base is unavailable rather than answer
 * from memory. MCP_TOKEN is read here, per call, from the environment (the
 * deployment's secret) — never from a NEXT_PUBLIC_* variable, which would be
 * inlined into the browser bundle.
 */

/** A tool call that takes longer than this is treated as unreachable. */
const CALL_TIMEOUT_MS = 15_000;
/** The tool list is refetched this often, so a redeployed server is picked up. */
const TOOLS_TTL_MS = 10 * 60_000;

interface McpConfig {
  url: string;
  token: string;
}

let warnedHalfConfigured = false;

function mcpConfig(): McpConfig | null {
  const url = process.env.MCP_URL?.trim();
  const token = process.env.MCP_TOKEN?.trim();
  if (url && token) return { url, token };
  if ((url || token) && !warnedHalfConfigured) {
    // Names only — never a value.
    warnedHalfConfigured = true;
    console.warn('[chat] {"event":"mcp_config","status":"incomplete","need":["MCP_URL","MCP_TOKEN"]}');
  }
  return null;
}

/** MCP's `{ name, description, inputSchema }` — what toClaudeTools needs. */
type McpToolInfo = { name: string; description?: string; inputSchema: Record<string, unknown> };

class McpKnowledgeBase implements KnowledgeBase {
  private client: Promise<Client> | null = null;
  private cachedTools: { at: number; tools: Anthropic.Beta.BetaTool[]; names: Set<string> } | null = null;

  readonly config: McpConfig;

  constructor(config: McpConfig) {
    this.config = config;
  }

  /**
   * One connection per process. The server is stateless (a fresh McpServer
   * per POST, no session), so a connection stays usable across requests; on
   * any failure it is dropped and the next call reconnects.
   */
  private connect(): Promise<Client> {
    if (!this.client) {
      const transport = new StreamableHTTPClientTransport(new URL(this.config.url), {
        requestInit: {
          headers: { Authorization: `Bearer ${this.config.token}` },
          // Never follow a redirect with the token on it.
          redirect: "error",
        },
      });
      const client = new Client({ name: "asylguiden-chat", version: "1.0.0" });
      this.client = client.connect(transport).then(
        () => client,
        (err) => {
          this.client = null;
          throw err;
        },
      );
    }
    return this.client;
  }

  private reset(): void {
    const pending = this.client;
    this.client = null;
    pending?.then((c) => c.close()).catch(() => {});
  }

  async tools(signal?: AbortSignal): Promise<Anthropic.Beta.BetaTool[]> {
    const now = Date.now();
    if (this.cachedTools && now - this.cachedTools.at < TOOLS_TTL_MS) return this.cachedTools.tools;
    try {
      const client = await this.connect();
      const listed: McpToolInfo[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined, { signal, timeout: CALL_TIMEOUT_MS });
        listed.push(...(page.tools as McpToolInfo[]));
        cursor = page.nextCursor;
      } while (cursor);
      const tools = toClaudeTools(listed);
      // Keep the previous array when nothing changed: same bytes, same cache.
      const same = this.cachedTools && JSON.stringify(this.cachedTools.tools) === JSON.stringify(tools);
      const kept = same && this.cachedTools ? this.cachedTools.tools : tools;
      this.cachedTools = { at: now, tools: kept, names: new Set(kept.map((t) => t.name)) };
      return kept;
    } catch (err) {
      this.reset();
      // A stale list still describes callable tools; serving it keeps the chat
      // up (calls then fail visibly) instead of failing every request.
      if (this.cachedTools) return this.cachedTools.tools;
      throw err;
    }
  }

  async call(name: string, input: unknown, signal?: AbortSignal): Promise<ToolOutcome> {
    const args = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    let result;
    try {
      const client = await this.connect();
      result = await client.callTool({ name, arguments: args }, undefined, { signal, timeout: CALL_TIMEOUT_MS });
    } catch (err) {
      if (signal?.aborted) throw err;
      this.reset();
      return { content: UNREACHABLE_RESULT, isError: true };
    }
    const parts = Array.isArray(result.content) ? result.content : [];
    const text = parts
      .filter((p): p is { type: "text"; text: string } => p?.type === "text" && typeof p.text === "string")
      .map((p) => p.text)
      .join("\n");
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = undefined;
    }
    // A tool-level error (bad arguments, Strapi down) is reported by the server
    // with isError; the model sees its text and can correct the call.
    return { content: text || UNREACHABLE_RESULT, isError: result.isError === true || !text, data };
  }
}

let instance: McpKnowledgeBase | null = null;

/**
 * The knowledge base, or null when MCP_URL/MCP_TOKEN are not both set. Read
 * per request, so setting or rotating them needs only a pod restart (or none).
 */
export function knowledgeBase(): KnowledgeBase | null {
  const config = mcpConfig();
  if (!config) {
    instance = null;
    return null;
  }
  if (!instance || instance.config.url !== config.url || instance.config.token !== config.token) {
    instance = new McpKnowledgeBase(config);
  }
  return instance;
}
