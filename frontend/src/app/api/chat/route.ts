import { chatClient, chatModel, isChatConfigured } from "@/lib/chat/config";
import { handleChat } from "@/lib/chat/handler";
import { logChatCall } from "@/lib/chat/log";
import { createRateLimiter } from "@/lib/community-tip-server";

/**
 * POST /api/chat (#25) — streams a Claude answer as Server-Sent Events.
 * All logic lives in `lib/chat/handler.ts`; see there for the wire format.
 *
 * Without ANTHROPIC_API_KEY the route answers 503 and calls nothing, so it is
 * safe to deploy before the key exists.
 *
 * The middleware matcher skips /api, so nothing in front of this route limits
 * it. Until #29 lands proper per-session/per-IP limits and a token budget,
 * a generous per-IP cap stands in against obvious scripting. It is in-process,
 * so it applies per pod, and many people can share one IP (housing, CGNAT) —
 * hence generous.
 */

// The SDK and a long-lived stream need the Node runtime, not edge.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const allowPerIp = createRateLimiter(30, 60 * 1000);

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function POST(request: Request) {
  return handleChat(request, {
    getClient: chatClient,
    model: chatModel,
    log: logChatCall,
    allow: (req) => allowPerIp(clientIp(req)),
  });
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
