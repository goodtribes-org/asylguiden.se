import { z } from "zod";

/**
 * Validation and size caps for a /api/chat request (#25).
 *
 * The API is stateless, so the browser sends the whole conversation on every
 * call — which means the caller can write any history it likes. Everything here
 * is untrusted: only plain-text user/assistant turns are accepted (no content
 * blocks, tool results or system turns), roles must alternate starting and
 * ending with the user, and every dimension is capped so one request cannot
 * buy an unbounded amount of tokens. Rate limits and the per-conversation token
 * budget are in `protection.ts` (#29).
 */

/** Raw body cap, checked before JSON parsing. */
export const MAX_REQUEST_BYTES = 128 * 1024;
/** Turns per conversation the route will forward. */
export const MAX_MESSAGES = 40;
/** Characters in one turn. */
export const MAX_MESSAGE_CHARS = 4_000;
/** Characters across the whole history. */
export const MAX_TOTAL_CHARS = 32_000;

const turnSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
  })
  .strict();

/**
 * Site locales the chat accepts as context (#27). Mirrors `routing.locales` in
 * i18n/routing.ts (a test keeps them equal); duplicated so this module stays
 * free of next-intl imports.
 */
export const CHAT_LOCALES = ["sv", "en", "ar", "fa", "ti", "so", "uk"] as const;

export const chatRequestSchema = z
  .object({
    messages: z.array(turnSchema).min(1).max(MAX_MESSAGES),
    // Optional per-request context from the page (#27). Both are closed sets,
    // never free text: they end up in a system-role message, so anything the
    // client could write here would be an operator-level injection channel.
    locale: z.enum(CHAT_LOCALES).optional(),
    country: z.string().regex(/^[a-z]{2}$/).optional(),
    // A random id the browser makes per conversation (#29, `lib/chat/history.ts`),
    // used only as an in-memory key for the per-conversation token budget.
    // Never logged, never stored.
    conversationId: z.string().uuid().optional(),
  })
  .strict()
  .superRefine(({ messages }, ctx) => {
    let total = 0;
    messages.forEach((m, i) => {
      total += m.content.length;
      const expected = i % 2 === 0 ? "user" : "assistant";
      if (m.role !== expected) {
        ctx.addIssue({ code: "custom", path: ["messages", i, "role"], message: "roles must alternate, starting with user" });
      }
    });
    if (messages[messages.length - 1]?.role !== "user") {
      ctx.addIssue({ code: "custom", path: ["messages"], message: "last turn must be the user's" });
    }
    if (total > MAX_TOTAL_CHARS) {
      ctx.addIssue({ code: "custom", path: ["messages"], message: "conversation too long" });
    }
  });

export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type ChatTurn = ChatRequest["messages"][number];

export type ParseResult =
  | { ok: true; value: ChatRequest }
  | { ok: false; status: 400 | 413; code: "invalid" | "too_large" };

/** Parse a raw body. Never echoes the body back — zod issues stay internal. */
export function parseChatRequest(raw: string): ParseResult {
  if (Buffer.byteLength(raw, "utf8") > MAX_REQUEST_BYTES) {
    return { ok: false, status: 413, code: "too_large" };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, code: "invalid" };
  }
  const parsed = chatRequestSchema.safeParse(json);
  if (!parsed.success) return { ok: false, status: 400, code: "invalid" };
  return { ok: true, value: parsed.data };
}
