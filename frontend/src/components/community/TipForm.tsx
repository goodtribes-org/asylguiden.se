"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { TIP_BODY_MAX, TIP_BODY_MIN } from "@/lib/community-tip-schema";
import { detectPii, piiKinds } from "@/lib/pii";

/**
 * Submission form for a community tip (#35), shown only to signed-in users.
 *
 * Session state is fetched here rather than read on the server, so the guide
 * page stays statically cacheable for everyone. This is only presentation: the
 * API route checks the session itself and answers 401 without one.
 *
 * The form says up front that tips are moderated before anyone sees them, and
 * what not to write. While the user types, the shared scrubber (#36) looks for
 * personal data and the form says WHAT it found and WHY it matters ("other
 * people can read this") — this is the one point where the writer can still
 * rephrase. It never blocks: if they send anyway, the server masks what it
 * found before the tip is stored.
 */

const formSchema = z.object({
  body: z.string().trim().min(TIP_BODY_MIN).max(TIP_BODY_MAX),
  stepKey: z.string(),
  website: z.string().optional(),
});

type FormValues = z.infer<typeof formSchema>;

type Status = "idle" | "sent" | "error" | "rate_limited";

export function TipForm({
  guideDocumentId,
  steps,
  locale,
}: {
  guideDocumentId: string;
  steps: Array<{ key: string; label: string }>;
  locale: string;
}) {
  const t = useTranslations("community.form");
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [status, setStatus] = useState<Status>("idle");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/session")
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => !cancelled && setSignedIn(Boolean(s?.user)))
      .catch(() => !cancelled && setSignedIn(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { body: "", stepKey: "", website: "" },
  });

  const body = useWatch({ control, name: "body" });
  const found = useMemo(() => piiKinds(detectPii(body ?? "")), [body]);

  async function onSubmit(values: FormValues) {
    setStatus("idle");
    const res = await fetch("/api/community-tip", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: values.body,
        locale,
        guideDocumentId,
        stepKey: values.stepKey || null,
        website: values.website,
      }),
    }).catch(() => null);

    if (res?.status === 401) {
      setSignedIn(false);
      return;
    }
    if (res?.status === 429) {
      setStatus("rate_limited");
      return;
    }
    if (!res?.ok) {
      setStatus("error");
      return;
    }
    reset();
    setStatus("sent");
  }

  // Unknown yet: render nothing rather than flash the wrong state.
  if (signedIn === null) return null;

  if (!signedIn) {
    return (
      <p className="mt-6 text-sm text-gray-700">
        {t("loginPrompt")}{" "}
        <Link href={`/${locale}/login`} className="font-medium text-primary-700 underline">
          {t("loginLink")}
        </Link>
      </p>
    );
  }

  const bodyError = errors.body
    ? errors.body.type === "too_big"
      ? t("tooLong", { max: TIP_BODY_MAX })
      : t("tooShort", { min: TIP_BODY_MIN })
    : undefined;

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
      <h3 className="text-lg font-semibold text-gray-900">{t("heading")}</h3>
      <p className="text-sm text-gray-700">{t("moderationNotice")}</p>
      <p className="rounded-md border border-amber-300 bg-white p-3 text-sm text-gray-800">
        {t("privacyWarning")}
      </p>

      {/* Always mounted, so a status change is announced (#40). */}
      <div role="status" aria-live="polite">
        {status === "sent" && (
          <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{t("success")}</p>
        )}
        {status === "error" && (
          <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{t("error")}</p>
        )}
        {status === "rate_limited" && (
          <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{t("rateLimited")}</p>
        )}
      </div>

      {steps.length > 0 && (
        <div>
          <label htmlFor="tip-step" className="mb-1 block text-sm font-medium text-gray-700">
            {t("stepLabel")}
          </label>
          <select
            id="tip-step"
            className="block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900"
            {...register("stepKey")}
          >
            <option value="">{t("wholeGuide")}</option>
            {steps.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label htmlFor="tip-body" className="mb-1 block text-sm font-medium text-gray-700">
          {t("bodyLabel")}
        </label>
        <textarea
          id="tip-body"
          rows={5}
          maxLength={TIP_BODY_MAX}
          aria-invalid={bodyError ? true : undefined}
          aria-describedby={
            [bodyError && "tip-body-error", found.length > 0 && "tip-pii-warning"]
              .filter(Boolean)
              .join(" ") || undefined
          }
          className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
          {...register("body")}
        />
        {bodyError && (
          <p id="tip-body-error" className="mt-1 text-sm text-red-700">
            {bodyError}
          </p>
        )}
        {/* Live region always mounted so the warning is announced when it appears. */}
        <div aria-live="polite">
          {found.length > 0 && (
            <div
              id="tip-pii-warning"
              className="mt-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900"
            >
              <p className="font-semibold">{t("pii.heading")}</p>
              <ul className="mt-1 list-disc ps-5">
                {found.map((kind) => (
                  <li key={kind}>{t(`pii.kinds.${kind}`)}</li>
                ))}
              </ul>
              <p className="mt-2">{t("pii.why")}</p>
              <p className="mt-1">{t("pii.willMask")}</p>
            </div>
          )}
        </div>
      </div>

      {/* Honeypot: off-screen, out of the tab order and hidden from assistive tech. */}
      <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
        <label htmlFor="tip-website">Website</label>
        <input id="tip-website" type="text" tabIndex={-1} autoComplete="off" {...register("website")} />
      </div>

      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? t("submitting") : t("submit")}
      </Button>
    </form>
  );
}
