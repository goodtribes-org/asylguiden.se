"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

/**
 * Per-step checklist for signed-in readers (#33), on the guide's journey map.
 *
 * One data source: /api/progress, backed by StepProgress. Steps are identified
 * by `key` (#7), never by position, so a step inserted in the middle of a guide
 * does not shift anyone's progress. Keys the user marked that are no longer in
 * the guide are ignored in the count.
 *
 * Signed out (the API answers 401), nothing renders: the guide reads exactly as
 * before. Progress changes are never logged or sent anywhere else.
 */

type ProgressState = {
  done: Set<string>;
  toggle: (stepKey: string, done: boolean) => void;
  pending: Set<string>;
  failed: boolean;
};

const ProgressContext = createContext<ProgressState | null>(null);

export function StepProgressProvider({
  guideDocumentId,
  stepKeys,
  children,
}: {
  guideDocumentId: string;
  stepKeys: string[];
  children: ReactNode;
}) {
  const t = useTranslations("progress");
  const locale = useLocale();
  const [signedIn, setSignedIn] = useState(false);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/progress?guide=${encodeURIComponent(guideDocumentId)}`, { cache: "no-store" })
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const data = (await res.json()) as { stepKeys: string[] };
        setDone(new Set(data.stepKeys));
        setSignedIn(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [guideDocumentId]);

  const toggle = useCallback(
    async (stepKey: string, next: boolean) => {
      setFailed(false);
      setPending((p) => new Set(p).add(stepKey));
      try {
        const res = await fetch("/api/progress", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ guideDocumentId, stepKey, done: next, locale }),
        });
        if (!res.ok) throw new Error();
        setDone((d) => {
          const copy = new Set(d);
          if (next) copy.add(stepKey);
          else copy.delete(stepKey);
          return copy;
        });
      } catch {
        setFailed(true);
      } finally {
        setPending((p) => {
          const copy = new Set(p);
          copy.delete(stepKey);
          return copy;
        });
      }
    },
    [guideDocumentId, locale]
  );

  const doneCount = stepKeys.filter((k) => done.has(k)).length;

  return (
    <ProgressContext.Provider value={signedIn ? { done, toggle, pending, failed } : null}>
      {signedIn && stepKeys.length > 0 && (
        <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4 print:hidden">
          <p className="text-sm font-medium text-gray-900" aria-live="polite">
            {t("summary", { done: doneCount, total: stepKeys.length })}
          </p>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={stepKeys.length}
            aria-valuenow={doneCount}
            aria-label={t("progressLabel")}
          >
            <div
              className="h-full rounded-full bg-primary-600"
              style={{ width: `${Math.round((doneCount / stepKeys.length) * 100)}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-gray-500">
            {t("privateNote")}{" "}
            <Link href={`/${locale}/profile/paths`} className="text-primary-700 underline hover:text-primary-800">
              {t("myPaths")}
            </Link>
          </p>
          {failed && (
            <p className="mt-2 text-sm text-red-700" role="alert">
              {t("saveFailed")}
            </p>
          )}
        </div>
      )}
      {children}
    </ProgressContext.Provider>
  );
}

/**
 * Whether the signed-in user has marked a step done; null when signed out or
 * outside the provider. The experience report form (#37) only shows for done steps.
 */
export function useStepDone(stepKey: string): boolean | null {
  const state = useContext(ProgressContext);
  if (!state) return null;
  return state.done.has(stepKey);
}

/** Checkbox for one step. Renders nothing outside a signed-in provider. */
export function StepCheckbox({ stepKey, title }: { stepKey: string; title: string }) {
  const t = useTranslations("progress");
  const state = useContext(ProgressContext);
  if (!state || !stepKey) return null;

  const checked = state.done.has(stepKey);
  return (
    <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-gray-800 print:hidden">
      <input
        type="checkbox"
        className="h-5 w-5 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
        checked={checked}
        disabled={state.pending.has(stepKey)}
        onChange={(e) => state.toggle(stepKey, e.target.checked)}
      />
      <span>{t("markDone")}</span>
      <span className="sr-only">: {title}</span>
    </label>
  );
}
