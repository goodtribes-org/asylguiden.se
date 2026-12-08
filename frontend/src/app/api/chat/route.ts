import { chatClient, chatModel, isChatConfigured } from "@/lib/chat/config";
import { handleChat } from "@/lib/chat/handler";
import { logChatCall, logChatToolCall } from "@/lib/chat/log";
import { knowledgeBase } from "@/lib/chat/mcp";
import { createChatProtection } from "@/lib/chat/protection";
import { recordChatStat } from "@/lib/chat/stats-db";

/**
 * POST /api/chat (#25) — streams a Claude answer as Server-Sent Events.
 * All logic lives in `lib/chat/handler.ts`; see there for the wire format.
 *
 * Without ANTHROPIC_API_KEY the route answers 503 and calls nothing, so it is
 * safe to deploy before the key exists.
 *
 * The middleware matcher skips /api, so the protection lives here (#29,
 * beslutslogg #20): per-session and per-IP rate limits and a per-conversation
 * token budget, all in this process's memory — with several replicas each pod
 * enforces its own copy.
 *
 * The knowledge base (#26) is optional: with MCP_URL and MCP_TOKEN set, the
 * route is an MCP client of the internal MCP service and gives Claude its tools;
 * without them the chat has no tools, exactly as before.
 */

// The SDK and a long-lived stream need the Node runtime, not edge.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const protection = createChatProtection();

export async function POST(request: Request) {
  try {
    return await handleChat(request, {
      getClient: chatClient,
      model: chatModel,
      log: logChatCall,
      protection,
      stats: recordChatStat,
      knowledge: knowledgeBase,
      logTool: logChatToolCall,
    });
  } catch (err) {
    // An exception escaping the handler would otherwise be printed by Next
    // with its message and stack — and a message can echo the input. Log the
    // class name only (beslutslogg #20).
    logChatCall({
      outcome: "internal_error",
      model: chatModel(),
      latencyMs: 0,
      errorClass: err instanceof Error ? err.name : typeof err,
    });
    return new Response(JSON.stringify({ error: "error", retryable: false }), {
      status: 500,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }
}

/**
 * GET /api/chat — `{ available }`, so the header can hide its chat link while
 * no key is configured (#28). Nothing else: no model, no limits, no key state
 * beyond on/off. Cached briefly, as it changes only when ops sets the key.
 */
export async function GET() {
  return Response.json(
    { available: isChatConfigured() },
    { headers: { "Cache-Control": "public, max-age=300" } },
  );
}
