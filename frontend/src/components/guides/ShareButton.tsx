"use client";

import { useState } from "react";
import { Check, ClipboardCopy, Share2 } from "lucide-react";
import { shareData } from "@/lib/share";

const BUTTON =
  "inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 print:hidden";

/** Absolute URL of a site path, from the page's own origin — no hostname baked in. */
function absolute(path: string): string {
  return new URL(path, window.location.origin).toString();
}

async function copy(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

type Status = "idle" | "copied" | "manual";

/** Polite status line plus, when the clipboard is unavailable, the text to copy by hand. */
function CopyStatus({ status, value, copied, manual }: { status: Status; value: string; copied: string; manual: string }) {
  return (
    <span role="status" aria-live="polite" className="text-sm text-gray-600 print:hidden">
      {status === "copied" && copied}
      {status === "manual" && (
        <label className="flex flex-col gap-1">
          <span>{manual}</span>
          {value.includes("\n") ? (
            <textarea
              readOnly
              value={value}
              rows={8}
              dir="auto"
              onFocus={(e) => e.currentTarget.select()}
              className="w-full max-w-xl rounded border border-gray-300 px-2 py-1 text-gray-900"
            />
          ) : (
            <input
              readOnly
              value={value}
              dir="ltr"
              onFocus={(e) => e.currentTarget.select()}
              className="w-72 max-w-full rounded border border-gray-300 px-2 py-1 text-gray-900"
            />
          )}
        </label>
      )}
    </span>
  );
}

/**
 * "Dela" (#114): the browser's own share sheet (Web Share API) where there is
 * one — that is how a phone hands the link to WhatsApp or SMS — and otherwise
 * the link is copied to the clipboard. No third-party share widget, no
 * tracking: nothing is sent anywhere until the reader picks a target.
 */
export function ShareButton({
  title,
  summary,
  path,
  labels,
}: {
  title: string;
  summary?: string | null;
  /** Site path of the page to share, e.g. `/sv/se/guides/<slug>`. */
  path: string;
  labels: { share: string; copied: string; copyManually: string };
}) {
  const [status, setStatus] = useState<Status>("idle");
  const [url, setUrl] = useState("");

  async function onShare() {
    const link = absolute(path);
    setUrl(link);
    const data = shareData({ title, summary, url: link });
    if (typeof navigator.share === "function" && (!navigator.canShare || navigator.canShare(data))) {
      try {
        await navigator.share(data);
        setStatus("idle");
        return;
      } catch (error) {
        // The reader closed the share sheet: that is an answer, not a failure.
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    setStatus((await copy(link)) ? "copied" : "manual");
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2 print:hidden">
      <button type="button" onClick={onShare} className={BUTTON}>
        <Share2 aria-hidden="true" className="h-4 w-4" />
        {labels.share}
      </button>
      <CopyStatus status={status} value={url} copied={labels.copied} manual={labels.copyManually} />
    </span>
  );
}

/**
 * Copies a guide's text-first version (#114) with its link appended, ready to
 * paste into WhatsApp or an SMS.
 */
export function CopyTextButton({
  text,
  path,
  labels,
}: {
  /** Plain text without the link; the link is added from the page's origin. */
  text: string;
  path: string;
  labels: { copy: string; copied: string; copyManually: string };
}) {
  const [status, setStatus] = useState<Status>("idle");
  const [value, setValue] = useState("");

  async function onCopy() {
    const full = `${text}\n\n${absolute(path)}`;
    setValue(full);
    setStatus((await copy(full)) ? "copied" : "manual");
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2 print:hidden">
      <button type="button" onClick={onCopy} className={BUTTON}>
        {status === "copied" ? (
          <Check aria-hidden="true" className="h-4 w-4" />
        ) : (
          <ClipboardCopy aria-hidden="true" className="h-4 w-4" />
        )}
        {labels.copy}
      </button>
      <CopyStatus status={status} value={value} copied={labels.copied} manual={labels.copyManually} />
    </span>
  );
}
