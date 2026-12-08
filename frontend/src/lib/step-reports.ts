import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { routing } from "@/i18n/routing";
import {
  ACCURACY_ANSWERS,
  DURATION_BUCKETS,
  INTERPRETER_ANSWERS,
  OFFICE_CITY_MAX,
  monthStart,
  summarizeReports,
  windowStart,
  type StepSummary,
} from "@/lib/step-report-aggregate";

/**
 * Experience reports (#37), server side. Never import from a client component.
 *
 * Privacy: a report says where someone is in their asylum process and how an
 * authority treated them. Nothing here or in the route logs a user id, a
 * guide or step id together with a user, or any answer, and none of it goes to
 * analytics. Only aggregates (lib/step-report-aggregate.ts) leave the server
 * for anyone but the reporter.
 */

/** What a report submission may contain. Every answer is optional; at least one is required. */
export const stepReportSchema = z
  .object({
    guideDocumentId: z.string().regex(/^[a-z0-9]{1,64}$/),
    stepKey: z.string().min(1).max(100),
    locale: z.enum(routing.locales),
    durationBucket: z.enum(DURATION_BUCKETS).nullable(),
    officeCity: z.string().trim().min(1).max(OFFICE_CITY_MAX).nullable(),
    interpreter: z.enum(INTERPRETER_ANSWERS).nullable(),
    infoAccurate: z.enum(ACCURACY_ANSWERS).nullable(),
  })
  .strict()
  .refine((r) => r.durationBucket || r.officeCity || r.interpreter || r.infoAccurate, {
    message: "at least one answer",
  });

export type StepReportInput = z.infer<typeof stepReportSchema>;

/**
 * Public summaries for one guide, by step key. Only steps that pass the
 * minimums are present. Never throws — the guide page renders without them if
 * the database is unreachable (or a CI build has none).
 */
export async function getStepReportSummaries(guideDocumentId: string): Promise<Record<string, StepSummary>> {
  try {
    const rows = await prisma.stepReport.findMany({
      where: { guideDocumentId, reportedMonth: { gte: windowStart(new Date()) } },
      select: { stepKey: true, durationBucket: true, officeCity: true, interpreter: true, infoAccurate: true },
    });
    return summarizeReports(rows);
  } catch {
    return {};
  }
}

/**
 * The step's reports that count toward the review signal: inside the window
 * and from a month AFTER the one in which a human last verified the guide.
 * Month resolution means reports from the verification month itself are left
 * out — erring toward not re-flagging what an editor has just checked.
 */
export async function reviewSignalRows(guideDocumentId: string, stepKey: string, lastVerifiedAt: string | null) {
  const window = windowStart(new Date());
  let since = window;
  if (lastVerifiedAt) {
    const verified = new Date(lastVerifiedAt);
    if (!Number.isNaN(verified.getTime())) {
      const after = monthStart(verified);
      after.setUTCMonth(after.getUTCMonth() + 1);
      if (after > since) since = after;
    }
  }
  return prisma.stepReport.findMany({
    where: { guideDocumentId, stepKey, reportedMonth: { gte: since } },
    select: { infoAccurate: true },
  });
}
