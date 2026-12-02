/**
 * Safe HTML for search highlights (#36).
 *
 * Meilisearch returns `_formatted` text with the highlight tags inserted, but
 * does NOT escape the indexed text around them. Rendering that as HTML trusted
 * every title and summary in the index — harmless while all of it was written
 * by editors, an XSS hole the moment community tips (written by anyone) are
 * indexed.
 *
 * So the search asks for two private-use characters as highlight markers, and
 * this escapes everything and only then turns the markers into <mark>. The
 * text a user wrote can never become markup.
 */

export const HIGHLIGHT_PRE = "";
export const HIGHLIGHT_POST = "";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

/**
 * Escaped HTML for `formatted` (falling back to `plain`), with only the
 * highlight markers rendered as <mark>. Unbalanced markers — a user can type
 * the characters too — are dropped rather than left to open a tag.
 */
export function highlightHtml(formatted: string | undefined | null, plain = ""): string {
  const escaped = escapeHtml(formatted || plain || "");
  let open = false;
  let out = "";
  for (const ch of escaped) {
    if (ch === HIGHLIGHT_PRE) {
      if (!open) out += '<mark class="bg-yellow-200">';
      open = true;
    } else if (ch === HIGHLIGHT_POST) {
      if (open) out += "</mark>";
      open = false;
    } else {
      out += ch;
    }
  }
  return open ? `${out}</mark>` : out;
}
