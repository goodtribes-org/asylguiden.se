import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getStepReportContext, sendReviewSignal } from "@/lib/strapi";
import { createRateLimiter } from "@/lib/community-tip-server";
import { isDocumentId } from "@/lib/saved-items";
import { reviewSignalRows, stepReportSchema } from "@/lib/step-reports";
import { monthStart, shouldFlagForReview } from "@/lib/step-report-aggregate";

// Experience reports (#37): the signed-in user's OWN reports. Public aggregates
// are computed server-side on the guide page; this route never returns anyone
// else's answers.
//
// The middleware matcher excludes /api, so every handler checks the session;
// the user id always comes from the session, never from the body.
//
// Privacy: never log a user id, a guide or step id, or any answer here. The
// free-text "what was missing" note does not come through this route at all —
// the form sends it to /api/community-tip, where it is scrubbed (#36) and goes
// to the moderation queue.

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

const MAX_REQUEST_BYTES = 4 * 1024;

// Edits are allowed (one report per step, replaced in place), but not endlessly.
const allowHourly = createRateLimiter(30, 60 * 60 * 1000);

const REPORT_FIELDS = {
  stepKey: true,
  durationBucket: true,
  officeCity: true,
  interpreter: true,
  infoAccurate: true,
} as const;

/** GET /api/step-reports?guide=<documentId> → the user's own reports for that guide, by step key. */
export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return unauthorized();

  const guideDocumentId = new URL(request.url).searchParams.get("guide");
  if (!isDocumentId(guideDocumentId)) {
    return NextResponse.json({ error: "guide required" }, { status: 400 });
  }

  const rows = await prisma.stepReport.findMany({
    where: { userId: session.user.id, guideDocumentId },
    select: REPORT_FIELDS,
  });

  return NextResponse.json({
    reports: Object.fromEntries(rows.map(({ stepKey, ...answers }) => [stepKey, answers])),
  });
}

/**
 * POST /api/step-reports → create or replace the user's report for one step.
 *
 * - Only for a step the user has marked done (#33) — the survey is for people
 *   who did the step.
 * - One report per user and step (unique index; upsert), so one account
 *   cannot move the aggregate by sending twenty.
 * - The step must exist in the published guide and the office must be one of
 *   the cities its authority lists: nothing typed by the user is stored.
 */
export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return unauthorized();
  const userId = session.user.id;

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_REQUEST_BYTES) {
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const parsed = stepReportSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const report = parsed.data;

  if (!allowHourly(userId)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const done = await prisma.stepProgress.findUnique({
    where: {
      userId_guideDocumentId_stepKey: { userId, guideDocumentId: report.guideDocumentId, stepKey: report.stepKey },
    },
    select: { id: true },
  });
  if (!done) {
    return NextResponse.json({ error: "step_not_done" }, { status: 409 });
  }

  let context;
  try {
    context = await getStepReportContext(report.locale, report.guideDocumentId);
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  const offices = context?.officesByStep.get(report.stepKey);
  if (!context || !offices) {
    return NextResponse.json({ error: "unknown_step" }, { status: 404 });
  }
  if (report.officeCity !== null && !offices.includes(report.officeCity)) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }

  const answers = {
    durationBucket: report.durationBucket,
    officeCity: report.officeCity,
    interpreter: report.interpreter,
    infoAccurate: report.infoAccurate,
    reportedMonth: monthStart(new Date()),
  };
  const key = { userId, guideDocumentId: report.guideDocumentId, stepKey: report.stepKey };
  await prisma.stepReport.upsert({
    where: { userId_guideDocumentId_stepKey: key },
    create: { ...key, ...answers },
    update: answers,
  });

  // A "did not match" can tip the step over the review threshold (#17).
  if (report.infoAccurate === "no") {
    const rows = await reviewSignalRows(report.guideDocumentId, report.stepKey, context.lastVerifiedAt);
    if (shouldFlagForReview(rows)) {
      await sendReviewSignal(report.guideDocumentId, report.stepKey, {
        notAccurate: rows.filter((r) => r.infoAccurate === "no").length,
        reports: rows.length,
      });
    }
  }

  return NextResponse.json({ success: true });
}

/** DELETE /api/step-reports?guide=<documentId>&step=<key> → delete the user's report for one step. */
export async function DELETE(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return unauthorized();

  const params = new URL(request.url).searchParams;
  const guideDocumentId = params.get("guide");
  const stepKey = params.get("step");
  if (!isDocumentId(guideDocumentId) || !stepKey || stepKey.length > 100) {
    return NextResponse.json({ error: "guide and step required" }, { status: 400 });
  }

  await prisma.stepReport.deleteMany({ where: { userId: session.user.id, guideDocumentId, stepKey } });
  return NextResponse.json({ success: true });
}
