import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getGuideStepKeys } from "@/lib/strapi";
import { routing } from "@/i18n/routing";
import { deleteAllUserData, isDocumentId } from "@/lib/saved-items";

// Step progress (#33). The middleware matcher excludes /api, so every handler
// checks the session itself; the user id always comes from the session.
//
// Privacy (#33 finding C): which steps someone has done says where they are in
// their asylum process. Never log a guide id, a step key or a user id here, and
// never pass any of it to analytics.

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

/** GET /api/progress?guide=<documentId> → the step keys the user has done. */
export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return unauthorized();

  const guideDocumentId = new URL(request.url).searchParams.get("guide");
  if (!isDocumentId(guideDocumentId)) {
    return NextResponse.json({ error: "guide required" }, { status: 400 });
  }

  const rows = await prisma.stepProgress.findMany({
    where: { userId: session.user.id, guideDocumentId },
    select: { stepKey: true },
  });

  return NextResponse.json({ stepKeys: rows.map((r) => r.stepKey) });
}

/**
 * POST /api/progress { guideDocumentId, stepKey, done, locale } → mark or unmark
 * one step. The step must exist in the guide: only keys Strapi knows are
 * stored, so the field cannot be used to keep free text (#33).
 */
export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return unauthorized();

  const body = await request.json().catch(() => null);
  const guideDocumentId = body?.guideDocumentId;
  const stepKey = body?.stepKey;
  const done = body?.done;
  const locale = (routing.locales as readonly string[]).includes(body?.locale) ? body.locale : routing.defaultLocale;
  if (!isDocumentId(guideDocumentId) || typeof stepKey !== "string" || typeof done !== "boolean") {
    return NextResponse.json({ error: "guideDocumentId, stepKey and done required" }, { status: 400 });
  }

  let guides;
  try {
    guides = await getGuideStepKeys(locale, [guideDocumentId]);
  } catch {
    return NextResponse.json({ error: "Could not verify the step" }, { status: 503 });
  }
  if (!guides.get(guideDocumentId)?.stepKeys.includes(stepKey)) {
    return NextResponse.json({ error: "Unknown step" }, { status: 404 });
  }

  const userId = session.user.id;
  if (done) {
    await prisma.stepProgress.upsert({
      where: { userId_guideDocumentId_stepKey: { userId, guideDocumentId, stepKey } },
      create: { userId, guideDocumentId, stepKey },
      update: {},
    });
  } else {
    await prisma.stepProgress.deleteMany({ where: { userId, guideDocumentId, stepKey } });
  }

  return NextResponse.json({ success: true });
}

/**
 * DELETE /api/progress → delete ALL of the user's data from #33 and #37: step
 * progress, saved items and experience reports (criterion 4). The account is kept.
 */
export async function DELETE() {
  const session = await auth();
  if (!session?.user?.id) return unauthorized();

  await deleteAllUserData(session.user.id);

  return NextResponse.json({ success: true });
}
