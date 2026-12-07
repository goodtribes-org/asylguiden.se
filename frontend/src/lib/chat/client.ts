/**
 * Browser side of /api/chat (#28): the SSE event parser, the history window
 * sent with each request, and the bidi helper for answers in RTL locales.
 *
 * Pure functions only, no React and no imports, so they run under `node --test`
 * and stay out of the server-only modules (the SDK, zod) on the client bundle.
 */

/**
 * Mirrors of the caps in request.ts. Duplicated so the client bundle does not
 * pull in zod; client.test.ts keeps them equal.
 */
export const MAX_MESSAGES = 40;
export const MAX_MESSAGE_CHARS = 4_000;
export const MAX_TOTAL_CHARS = 32_000;

/** Sources shown under one answer. More than this is noise on a phone screen. */
export const MAX_SOURCES = 6;

/**
 * A source card (#28 criterion 2). Built from structured data only, never by
 * digging links out of the answer text.
 *
 * The route does not send sources yet: #26 (knowledge-base tools) is expected
 * to add a `{ type: "sources", sources: ChatSource[] }` event with this shape.
 * Until then the UI simply never renders a card.
 */
export interface ChatSource {
  title: string;
  /** Site-relative path (`/sv/se/guides/…`) or an http(s) URL. */
  url: string;
  /** Authority name, e.g. "Migrationsverket". */
  authority?: string | null;
  /** Set only by a human (#10); null means "not checked". */
  lastVerifiedAt?: string | null;
  verificationStatus?: string | null;
}

export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "done"; truncated: boolean }
  | { type: "refusal" }
  | { type: "error"; code: string; retryable: boolean }
  | { type: "sources"; sources: ChatSource[] };

/**
 * A link target that is safe to put in an href: a site-relative path or an
 * absolute http(s) URL. Anything else (javascript:, data:, protocol-relative
 * `//host`) is null.
 */
export function safeHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\")) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** The host of an absolute URL, shown next to external links; null for site paths. */
export function linkHost(href: string): string | null {
  if (href.startsWith("/")) return null;
  try {
    return new URL(href).host;
  } catch {
    return null;
  }
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseSources(value: unknown): ChatSource[] {
  if (!Array.isArray(value)) return [];
  const sources: ChatSource[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const title = optionalString(item.title);
    const url = safeHref(item.url);
    if (!title || !url) continue;
    sources.push({
      title,
      url,
      authority: optionalString(item.authority),
      lastVerifiedAt: optionalString(item.lastVerifiedAt),
      verificationStatus: optionalString(item.verificationStatus),
    });
    if (sources.length >= MAX_SOURCES) break;
  }
  return sources;
}

/** One `data:` payload → an event, or null for anything unknown or malformed. */
export function parseEvent(data: string): ChatEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const event = value as Record<string, unknown>;
  switch (event.type) {
    case "text":
      return typeof event.text === "string" ? { type: "text", text: event.text } : null;
    case "done":
      return { type: "done", truncated: event.truncated === true };
    case "refusal":
      return { type: "refusal" };
    case "error":
      return {
        type: "error",
        code: typeof event.code === "string" ? event.code : "error",
        retryable: event.retryable === true,
      };
    case "sources":
      return { type: "sources", sources: parseSources(event.sources) };
    default:
      // Unknown types are ignored so the route can add events without
      // breaking browsers that still run an older bundle.
      return null;
  }
}

/**
 * Split buffered stream text into complete events and the unfinished tail.
 * Call with `rest + newChunk` each time; a chunk can end anywhere, including
 * in the middle of a multi-byte character (the caller's TextDecoder handles
 * that) or of a JSON payload (kept in `rest`).
 */
export function drainSse(buffer: string): { events: ChatEvent[]; rest: string } {
  const blocks = buffer.replace(/\r\n?/g, "\n").split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: ChatEvent[] = [];
  for (const block of blocks) {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;
    const event = parseEvent(data);
    if (event) events.push(event);
  }
  return { events, rest };
}

export interface HistoryTurn {
  role: "user" | "assistant";
  content: string;
  /** Only `complete` assistant turns are sent back as context. */
  status?: string;
}

export interface RequestTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * The turns to send for a question: the conversation so far, ending with the
 * user's newest turn, in the shape request.ts accepts.
 *
 * A user turn whose answer failed, was refused or broke off is left out
 * together with that answer, so roles still alternate. Long answers are cut to
 * the per-turn cap, and the oldest exchanges are dropped until the window fits
 * — the server rejects rather than trims, and a "conversation too long" error
 * halfway through a chat would be a dead end.
 */
export function requestTurns(history: HistoryTurn[]): RequestTurn[] {
  const turns: RequestTurn[] = [];
  const clip = (text: string) => text.trim().slice(0, MAX_MESSAGE_CHARS);

  for (let i = 0; i < history.length; i++) {
    const turn = history[i];
    if (turn.role !== "user" || !turn.content.trim()) continue;
    if (i === history.length - 1) {
      turns.push({ role: "user", content: clip(turn.content) });
      break;
    }
    const answer = history[i + 1];
    if (answer?.role === "assistant" && answer.status === "complete" && answer.content.trim()) {
      turns.push({ role: "user", content: clip(turn.content) }, { role: "assistant", content: clip(answer.content) });
    }
  }

  const total = () => turns.reduce((sum, t) => sum + t.content.length, 0);
  while (turns.length > 1 && (turns.length > MAX_MESSAGES || total() > MAX_TOTAL_CHARS)) {
    turns.splice(0, 2);
  }
  return turns;
}

export interface TextRun {
  text: string;
  /** A Latin-script run (an authority name, a URL) inside other text. */
  latin: boolean;
}

// A Latin letter, then letters, digits and URL punctuation, with spaces only
// between Latin words: "Migrationsverket", "Skatteverket Malmö",
// "https://www.migrationsverket.se/x?y=1".
const LATIN_RUN =
  /[A-Za-zÀ-ɏ](?:[A-Za-z0-9À-ɏ._~:/?#@!$&*+=%-]|[ \t]+(?=[A-Za-zÀ-ɏ0-9]))*/g;
// Sentence punctuation after a name belongs to the surrounding sentence.
const TRAILING_PUNCTUATION = /[.,:;!?]+$/;

/**
 * Split text into Latin and non-Latin runs, so the Latin ones can be wrapped
 * in <bdi> in an RTL answer. Without isolation, punctuation and digits next to
 * "Migrationsverket" or a URL are reordered by the bidi algorithm and land on
 * the wrong side of the word — and a garbled URL is not cosmetic when someone
 * has to type it.
 */
export function splitLatinRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  let last = 0;
  for (const match of text.matchAll(LATIN_RUN)) {
    const start = match.index ?? 0;
    const word = match[0].replace(TRAILING_PUNCTUATION, "");
    if (!word) continue;
    if (start > last) runs.push({ text: text.slice(last, start), latin: false });
    runs.push({ text: word, latin: true });
    last = start + word.length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), latin: false });
  return runs;
}
