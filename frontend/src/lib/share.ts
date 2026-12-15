// Sharing and the text-first view of a guide (#114). Pure, no imports, so
// `node --test` can run it. Nothing here talks to a share service: sharing goes
// through the browser's own share sheet or the clipboard.

/** Locales written right to left. Persian too, not only Arabic. */
const RTL_LOCALES = new Set(["ar", "fa"]);

export function textDirection(locale: string | null | undefined): "rtl" | "ltr" {
  return locale && RTL_LOCALES.has(locale.split("-")[0]) ? "rtl" : "ltr";
}

function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * The payload for `navigator.share`: title, a short text and the link. The
 * summary is cut at a word so a chat preview stays readable; the link is never
 * cut. Empty parts are left out rather than sent as empty strings.
 */
export function shareData(
  input: { title: string; summary?: string | null; url: string },
  maxSummary = 200
): { title: string; text: string; url: string } {
  const title = clean(input.title);
  let summary = clean(input.summary);
  if (summary.length > maxSummary) {
    const cut = summary.slice(0, maxSummary);
    const space = cut.lastIndexOf(" ");
    summary = `${(space > maxSummary / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  return { title, text: [title, summary].filter(Boolean).join("\n"), url: input.url };
}


// Plain-text guide

/** Minimal Strapi blocks shape — paragraphs, lists, headings, links, text. */
export interface TextBlock {
  type?: string;
  text?: string;
  children?: TextBlock[];
}

function inlineText(node: TextBlock): string {
  if (typeof node.text === "string") return node.text;
  return (node.children ?? []).map(inlineText).join("");
}

/** Strapi rich-text blocks as plain lines: list items get "- ", blocks a line each. */
export function blocksToText(blocks: TextBlock[] | null | undefined): string {
  const lines: string[] = [];
  for (const block of blocks ?? []) {
    if (block.type === "list") {
      for (const item of block.children ?? []) {
        const text = clean(inlineText(item));
        if (text) lines.push(`- ${text}`);
      }
    } else {
      const text = clean(inlineText(block));
      if (text) lines.push(text);
    }
  }
  return lines.join("\n");
}

export interface PlainTextStep {
  title: string;
  description?: TextBlock[] | null;
  authority?: { name: string; phone?: string | null } | null;
  estimatedTime?: string | null;
  cost?: string | null;
  requiredDocuments?: Array<{ label: string; description?: string | null }> | null;
  warningNote?: string | null;
  actionUrl?: string | null;
}

/** Translated labels, so this stays free of next-intl. */
export interface PlainTextLabels {
  step: (number: number) => string;
  totalTime: string;
  authority: string;
  phone: string;
  estimatedTime: string;
  cost: string;
  bring: string;
  warning: string;
  link: string;
}

/**
 * A guide as plain text for WhatsApp/SMS: no markup, one fact per line, steps
 * numbered, a blank line between steps, the guide's link (if given) at the end.
 */
export function guideAsPlainText(
  guide: { title: string; summary?: string | null; estimatedTotalTime?: string | null; steps: PlainTextStep[]; url?: string },
  labels: PlainTextLabels
): string {
  const parts: string[] = [];
  const head = [clean(guide.title), clean(guide.summary)].filter(Boolean);
  if (clean(guide.estimatedTotalTime)) head.push(`${labels.totalTime}: ${clean(guide.estimatedTotalTime)}`);
  parts.push(head.join("\n"));

  guide.steps.forEach((step, index) => {
    const lines = [`${labels.step(index + 1)}: ${clean(step.title)}`];
    const description = blocksToText(step.description);
    if (description) lines.push(description);
    if (step.authority?.name) {
      lines.push(`${labels.authority}: ${clean(step.authority.name)}`);
      if (clean(step.authority.phone)) lines.push(`${labels.phone}: ${clean(step.authority.phone)}`);
    }
    if (clean(step.estimatedTime)) lines.push(`${labels.estimatedTime}: ${clean(step.estimatedTime)}`);
    if (clean(step.cost)) lines.push(`${labels.cost}: ${clean(step.cost)}`);
    const docs = (step.requiredDocuments ?? []).filter((d) => clean(d.label));
    if (docs.length > 0) {
      lines.push(`${labels.bring}:`);
      for (const doc of docs) {
        lines.push(`- ${[clean(doc.label), clean(doc.description)].filter(Boolean).join(" — ")}`);
      }
    }
    if (clean(step.warningNote)) lines.push(`${labels.warning}: ${clean(step.warningNote)}`);
    if (clean(step.actionUrl)) lines.push(`${labels.link}: ${clean(step.actionUrl)}`);
    parts.push(lines.join("\n"));
  });

  if (guide.url) parts.push(guide.url);
  return parts.filter(Boolean).join("\n\n");
}
