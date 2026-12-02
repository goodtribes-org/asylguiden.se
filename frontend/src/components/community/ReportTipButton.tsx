"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Flag } from "lucide-react";

/**
 * "Report this tip" (#36). A report hides the tip at once and sends it back to
 * the moderation queue; the route requires sign-in and is rate-limited.
 */
export function ReportTipButton({ documentId }: { documentId: string }) {
  const t = useTranslations("community.report");
  const [state, setState] = useState<"idle" | "sending" | "done" | "login" | "error">("idle");

  async function report() {
    if (!window.confirm(t("confirm"))) return;
    setState("sending");
    const res = await fetch("/api/community-tip/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId }),
    }).catch(() => null);
    if (res?.status === 401) setState("login");
    else setState(res?.ok ? "done" : "error");
  }

  return (
    <div className="mt-2 text-xs" aria-live="polite">
      {state === "done" ? (
        <p className="text-gray-700">{t("done")}</p>
      ) : state === "login" ? (
        <p className="text-gray-700">{t("login")}</p>
      ) : (
        <>
          <button
            type="button"
            onClick={report}
            disabled={state === "sending"}
            className="inline-flex items-center gap-1 text-gray-600 underline hover:text-gray-900 disabled:opacity-50"
          >
            <Flag aria-hidden="true" className="h-3.5 w-3.5" />
            {t("button")}
          </button>
          {state === "error" && <p className="mt-1 text-red-700">{t("error")}</p>}
        </>
      )}
    </div>
  );
}
