"use client";

import { useId, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { TIP_BODY_MAX, TIP_BODY_MIN } from "@/lib/community-tip-schema";
import { detectPii, piiKinds } from "@/lib/pii";
import { ACCURACY_ANSWERS, DURATION_BUCKETS, INTERPRETER_ANSWERS } from "@/lib/step-report-aggregate";
import { useStepDone } from "./StepProgress";

/**
 * Structured experience report for one guide step (#37).
 *
 * Shown only to a signed-in user who has marked the step done (#33); renders
 * nothing otherwise. Collapsed by default, so the guide reads as before.
 *
 * Four questions are fixed choices and go to /api/step-reports, one report per
 * user and step (sending again replaces it). The fifth — "did you need
 * something the guide did not say?" — is free text, and is NOT stored with the
 * report: it is sent as a community tip through /api/community-tip, the same
 * path as TipForm, so it gets the same live personal-data warning and server
 * masking (#36) and waits in the same moderation queue. Nothing typed here is
 * shown on the site unless an editor publishes it.
 */

const NONE = "";

const formSchema = z.object({
  durationBucket: z.union([z.enum(DURATION_BUCKETS), z.literal(NONE)]),
  officeCity: z.string(),
  interpreter: z.union([z.enum(INTERPRETER_ANSWERS), z.literal(NONE)]),
  infoAccurate: z.union([z.enum(ACCURACY_ANSWERS), z.literal(NONE)]),
  note: z
    .string()
    .trim()
    .max(TIP_BODY_MAX)
    .refine((v) => v.length === 0 || v.length >= TIP_BODY_MIN),
});

type FormValues = z.infer<typeof formSchema>;

type Saved = {
  durationBucket: string | null;
  officeCity: string | null;
  interpreter: string | null;
  infoAccurate: string | null;
};

type Status = "idle" | "saved" | "savedNoteSent" | "noteSent" | "noteFailed" | "error" | "rateLimited" | "empty" | "deleted";

const EMPTY: FormValues = { durationBucket: NONE, officeCity: NONE, interpreter: NONE, infoAccurate: NONE, note: "" };

export function StepReportForm({
  guideDocumentId,
  stepKey,
  offices,
  locale,
}: {
  guideDocumentId: string;
  stepKey: string;
  /** City choices from the step authority's offices (#9); the question is hidden when empty. */
  offices: string[];
  locale: string;
}) {
  const done = useStepDone(stepKey);
  if (!done) return null;
  return <ReportForm guideDocumentId={guideDocumentId} stepKey={stepKey} offices={offices} locale={locale} />;
}

function ReportForm({
  guideDocumentId,
  stepKey,
  offices,
  locale,
}: {
  guideDocumentId: string;
  stepKey: string;
  offices: string[];
  locale: string;
}) {
  const t = useTranslations("stepReports");
  const tTip = useTranslations("community.form");
  const id = useId();
  const [loaded, setLoaded] = useState(false);
  const [existing, setExisting] = useState(false);
  const [status, setStatus] = useState<Status>("idle");

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: EMPTY });

  const note = useWatch({ control, name: "note" });
  const found = useMemo(() => piiKinds(detectPii(note ?? "")), [note]);

  // Load the user's own earlier answer the first time the form is opened.
  async function onToggle(open: boolean) {
    if (!open || loaded) return;
    setLoaded(true);
    try {
      const res = await fetch(`/api/step-reports?guide=${encodeURIComponent(guideDocumentId)}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { reports: Record<string, Saved> };
      const mine = data.reports?.[stepKey];
      if (!mine) return;
      setExisting(true);
      reset({
        durationBucket: (mine.durationBucket ?? NONE) as FormValues["durationBucket"],
        officeCity: mine.officeCity && offices.includes(mine.officeCity) ? mine.officeCity : NONE,
        interpreter: (mine.interpreter ?? NONE) as FormValues["interpreter"],
        infoAccurate: (mine.infoAccurate ?? NONE) as FormValues["infoAccurate"],
        note: "",
      });
    } catch {
      // Opening the form without the earlier answer is fine.
    }
  }

  async function onSubmit(values: FormValues) {
    setStatus("idle");
    const answers = {
      durationBucket: values.durationBucket || null,
      officeCity: values.officeCity || null,
      interpreter: values.interpreter || null,
      infoAccurate: values.infoAccurate || null,
    };
    const hasAnswer = Object.values(answers).some(Boolean);
    if (!hasAnswer && !values.note) {
      setStatus("empty");
      return;
    }

    if (hasAnswer) {
      const res = await fetch("/api/step-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guideDocumentId, stepKey, locale, ...answers }),
      }).catch(() => null);
      if (res?.status === 429) {
        setStatus("rateLimited");
        return;
      }
      if (!res?.ok) {
        setStatus("error");
        return;
      }
      setExisting(true);
    }

    if (values.note) {
      // The moderated tip path (#35/#36): scrubbed on the server, a draft until an editor publishes it.
      const res = await fetch("/api/community-tip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: values.note, locale, guideDocumentId, stepKey }),
      }).catch(() => null);
      if (!res?.ok) {
        setStatus(res?.status === 429 ? "rateLimited" : hasAnswer ? "noteFailed" : "error");
        return;
      }
      setValue("note", "");
      setStatus(hasAnswer ? "savedNoteSent" : "noteSent");
      return;
    }
    setStatus("saved");
  }

  async function onDelete() {
    setStatus("idle");
    const res = await fetch(
      `/api/step-reports?guide=${encodeURIComponent(guideDocumentId)}&step=${encodeURIComponent(stepKey)}`,
      { method: "DELETE" }
    ).catch(() => null);
    if (!res?.ok) {
      setStatus("error");
      return;
    }
    setExisting(false);
    reset(EMPTY);
    setStatus("deleted");
  }

  const noteError = errors.note
    ? errors.note.type === "too_big"
      ? tTip("tooLong", { max: TIP_BODY_MAX })
      : t("form.noteTooShort", { min: TIP_BODY_MIN })
    : undefined;

  const radio = "h-4 w-4 border-gray-300 text-primary-600 focus:ring-primary-500";
  const select =
    "block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500";

  return (
    <details
      className="mt-3 rounded-lg border border-gray-200 bg-white print:hidden"
      onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer px-4 py-2 text-sm font-medium text-primary-700 hover:text-primary-800">
        {t("form.open")}
      </summary>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 px-4 pb-4 pt-2" noValidate>
        <p className="text-sm text-gray-700">{t("form.intro")}</p>
        {existing && <p className="text-sm text-gray-600">{t("form.existing")}</p>}

        <div>
          <label htmlFor={`${id}-duration`} className="mb-1 block text-sm font-medium text-gray-900">
            {t("form.durationLabel")}
          </label>
          <select id={`${id}-duration`} className={select} {...register("durationBucket")}>
            <option value={NONE}>{t("form.skip")}</option>
            {DURATION_BUCKETS.map((b) => (
              <option key={b} value={b}>
                {t(`buckets.${b}`)}
              </option>
            ))}
          </select>
        </div>

        {offices.length > 0 && (
          <div>
            <label htmlFor={`${id}-office`} className="mb-1 block text-sm font-medium text-gray-900">
              {t("form.officeLabel")}
            </label>
            <select id={`${id}-office`} className={select} {...register("officeCity")}>
              <option value={NONE}>{t("form.skip")}</option>
              {offices.map((city) => (
                <option key={city} value={city}>
                  {city}
                </option>
              ))}
            </select>
          </div>
        )}

        <fieldset>
          <legend className="mb-1 text-sm font-medium text-gray-900">{t("form.interpreterLabel")}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {INTERPRETER_ANSWERS.map((a) => (
              <label key={a} className="inline-flex items-center gap-2 text-sm text-gray-800">
                <input type="radio" value={a} className={radio} {...register("interpreter")} />
                {t(`form.interpreter.${a}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-1 text-sm font-medium text-gray-900">{t("form.accuracyLabel")}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {ACCURACY_ANSWERS.map((a) => (
              <label key={a} className="inline-flex items-center gap-2 text-sm text-gray-800">
                <input type="radio" value={a} className={radio} {...register("infoAccurate")} />
                {t(`form.accuracy.${a}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor={`${id}-note`} className="mb-1 block text-sm font-medium text-gray-900">
            {t("form.noteLabel")}
          </label>
          <p id={`${id}-note-help`} className="mb-2 text-sm text-gray-600">
            {t("form.noteHelp")}
          </p>
          <textarea
            id={`${id}-note`}
            rows={3}
            maxLength={TIP_BODY_MAX}
            aria-invalid={noteError ? true : undefined}
            aria-describedby={
              [`${id}-note-help`, noteError && `${id}-note-error`, found.length > 0 && `${id}-pii`]
                .filter(Boolean)
                .join(" ")
            }
            className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
            {...register("note")}
          />
          {noteError && (
            <p id={`${id}-note-error`} className="mt-1 text-sm text-red-700">
              {noteError}
            </p>
          )}
          {/* Same live warning as the tip form (#36); always mounted so it is announced. */}
          <div aria-live="polite">
            {found.length > 0 && (
              <div id={`${id}-pii`} className="mt-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
                <p className="font-semibold">{tTip("pii.heading")}</p>
                <ul className="mt-1 list-disc ps-5">
                  {found.map((kind) => (
                    <li key={kind}>{tTip(`pii.kinds.${kind}`)}</li>
                  ))}
                </ul>
                <p className="mt-2">{tTip("pii.why")}</p>
                <p className="mt-1">{tTip("pii.willMask")}</p>
              </div>
            )}
          </div>
        </div>

        <div role="status" aria-live="polite">
          {status === "saved" && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{t("form.saved")}</p>}
          {(status === "savedNoteSent" || status === "noteSent") && (
            <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">
              {status === "savedNoteSent" && <>{t("form.saved")} </>}
              {t("form.noteSent")}
            </p>
          )}
          {status === "deleted" && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{t("form.deleted")}</p>}
          {status === "noteFailed" && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{t("form.noteFailed")}</p>}
          {status === "error" && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{t("form.error")}</p>}
          {status === "rateLimited" && (
            <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{tTip("rateLimited")}</p>
          )}
          {status === "empty" && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{t("form.empty")}</p>}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={isSubmitting}>
            {isSubmitting ? tTip("submitting") : t("form.submit")}
          </Button>
          {existing && (
            <Button type="button" variant="outline" size="sm" onClick={onDelete} disabled={isSubmitting}>
              {t("form.delete")}
            </Button>
          )}
        </div>
      </form>
    </details>
  );
}
