import type Anthropic from "@anthropic-ai/sdk";
import type { ChatSource } from "./client.ts";

/**
 * The chat's view of the knowledge base (#26): the MCP server's tools, as
 * plain Claude tool definitions, and a way to run one. The handler only sees
 * this interface, so it can be tested without a server; `mcp.ts` implements it
 * over the MCP TypeScript SDK.
 *
 * Why a client and not Claude's MCP connector (beslutslogg #11, #21): the
 * connector is opened from Anthropic's infrastructure and cannot reach a
 * cluster-internal service, and #24 deliberately gives the MCP server no
 * ingress. So the chat backend is the MCP client and runs the tool loop itself;
 * Anthropic sees the tool definitions and results, never the URL or the token.
 */
export interface KnowledgeBase {
  /**
   * The tool definitions, sorted by name. Tools render first in the cached
   * prompt prefix, so the list must be byte-identical between requests — any
   * reordering silently drops the cache hit rate to zero.
   */
  tools(signal?: AbortSignal): Promise<Anthropic.Beta.BetaTool[]>;
  /** Run one tool. Never throws for a tool-level failure; `isError` says so. */
  call(name: string, input: unknown, signal?: AbortSignal): Promise<ToolOutcome>;
}

export interface ToolOutcome {
  /** What goes back to the model as the tool_result. */
  content: string;
  isError: boolean;
  /** Parsed JSON payload, when the tool returned JSON (all six do). */
  data?: unknown;
}

/** What the model is told when the knowledge base cannot be reached. Never the underlying error. */
export const UNREACHABLE_RESULT =
  "The asylguiden.se knowledge base could not be reached. Do not answer the factual question from memory; tell the user the knowledge base is unavailable right now and suggest trying again later.";

/** A tool name the model invented. */
export const UNKNOWN_TOOL_RESULT = "Unknown tool. Use only the tools you were given.";

/**
 * MCP tool list → Claude tool definitions: name, description, input schema,
 * sorted by name, nothing else (MCP annotations and titles are not Claude
 * fields). Deterministic, so the cached prefix stays stable (plan finding C).
 */
export function toClaudeTools(
  mcpTools: { name: string; description?: string; inputSchema: Record<string, unknown> }[],
): Anthropic.Beta.BetaTool[] {
  return [...mcpTools]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((t) => ({
      name: t.name,
      ...(t.description ? { description: t.description } : {}),
      input_schema: { ...t.inputSchema, type: "object" } as Anthropic.Beta.BetaTool.InputSchema,
    }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The hit count for the log line — the same rule as the MCP server's own
 * `instrumentTool` counters (mcp/src/tools/index.ts): search = official +
 * community hits, lookups = 1/0 on `found`, lists = their length. Null when the
 * payload has none of these shapes.
 */
export function countHits(data: unknown): number | null {
  if (!isRecord(data)) return null;
  if (Array.isArray(data.official) || Array.isArray(data.community)) {
    return (
      (Array.isArray(data.official) ? data.official.length : 0) +
      (Array.isArray(data.community) ? data.community.length : 0)
    );
  }
  if (Array.isArray(data.authorities)) return data.authorities.length;
  if (Array.isArray(data.countries)) return data.countries.length;
  if (typeof data.found === "boolean") return data.found ? 1 : 0;
  return null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Site-relative path or http(s) URL; anything else is dropped (the browser checks again). */
function linkable(value: unknown): string | null {
  const url = str(value);
  if (!url) return null;
  if (url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\")) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Source cards from one tool payload (#28's `sources` event): every object
 * carrying a `provenance` that is OFFICIAL. Community content is never a
 * source card — it has no source and must not read as one (#23, beslut 4).
 * Built from structured fields only, never from the answer text.
 */
export function sourcesOf(data: unknown): ChatSource[] {
  const out: ChatSource[] = [];
  const visit = (value: unknown, depth: number) => {
    if (depth > 4) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!isRecord(value)) return;
    const p = value.provenance;
    if (isRecord(p)) {
      if (p.provenanceType === "official") {
        const title = str(value.title) ?? str(value.term) ?? str(value.name);
        const url = linkable(value.link) ?? linkable(p.sourceUrl) ?? linkable(value.website);
        if (title && url) {
          out.push({
            title,
            url,
            authority: str(p.sourceAuthority),
            lastVerifiedAt: str(p.lastVerifiedAt),
            verificationStatus: str(p.verificationStatus),
          });
        }
      }
      // A result's own provenance covers it; nothing nested (prerequisites,
      // community tips) is a separate source.
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === "community") continue;
      visit(child, depth + 1);
    }
  };
  visit(data, 0);
  return out;
}

/** Tools that look one thing up, as opposed to search_knowledge's candidate list. */
const LOOKUP_TOOLS = new Set(["get_guide", "get_step", "explain_concept", "find_authority"]);

/** How many search hits become cards when nothing better is known. */
const SEARCH_ONLY_SOURCES = 3;

/**
 * Pick the cards for one answer from everything the tools returned, deduped by
 * link. A search returns up to eight candidates, most of them not what the
 * answer used, so: links the answer actually contains come first, then results
 * of direct lookups; search hits only when there is nothing else.
 */
export function selectSources(
  collected: { tool: string; sources: ChatSource[] }[],
  answer: string,
  max: number,
): ChatSource[] {
  const seen = new Set<string>();
  const unique: { tool: string; source: ChatSource }[] = [];
  for (const { tool, sources } of collected) {
    for (const source of sources) {
      if (seen.has(source.url)) continue;
      seen.add(source.url);
      unique.push({ tool, source });
    }
  }
  const cited = unique.filter((u) => answer.includes(u.source.url));
  const lookups = unique.filter((u) => !cited.includes(u) && LOOKUP_TOOLS.has(u.tool));
  let picked = [...cited, ...lookups];
  if (picked.length === 0) picked = unique.slice(0, SEARCH_ONLY_SOURCES);
  return picked.slice(0, max).map((u) => u.source);
}
