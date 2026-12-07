"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";

/**
 * "Delete all my data" (#33 criterion 4): removes every step marked done and
 * every saved item, keeping the account. Two clicks — a confirm step in the
 * page, not a browser dialog, so it reads in the user's language and in RTL.
 */
export function DeleteMyDataButton() {
  const t = useTranslations("progress");
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");

  async function remove() {
    setState("busy");
    try {
      const res = await fetch("/api/progress", { method: "DELETE" });
      if (!res.ok) throw new Error();
      setState("done");
      setConfirming(false);
      router.refresh();
    } catch {
      setState("error");
    }
  }

  return (
    <div>
      {!confirming ? (
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setConfirming(true)}>
          <Trash2 aria-hidden="true" className="h-4 w-4" />
          {t("deleteAll")}
        </Button>
      ) : (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-gray-900">{t("deleteConfirm")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" className="bg-red-700 hover:bg-red-800" disabled={state === "busy"} onClick={remove}>
              {t("deleteConfirmButton")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      )}
      <p className="mt-2 text-sm" role="status">
        {state === "done" && <span className="text-gray-700">{t("deleted")}</span>}
        {state === "error" && <span className="text-red-700">{t("deleteFailed")}</span>}
      </p>
    </div>
  );
}
