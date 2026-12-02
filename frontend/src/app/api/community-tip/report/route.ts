import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import {
  STRAPI_URL,
  communityTipToken,
  contributorPseudonym,
  createRateLimiter,
} from "@/lib/community-tip-server";

/**
 * Report a published community tip (#36). Signed-in users only, rate-limited.
 *
 * A report takes the tip OFF the site at once and puts it back in the
 * moderation queue — unpublish first, review after. Wrongly hiding a useful tip
 * can be undone by republishing; a published personnummer cannot be unseen.
 * The abuse this invites (reporting good tips away) is bounded by sign-in and
 * the rate limit, and every report lands in front of a moderator.
 */

const reportSchema = z.object({
  documentId: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
});

// Per account: 10 reports an hour.
const allowReport = createRateLimiter(10, 60 * 60 * 1000);

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  if (Number(request.headers.get("content-length") ?? 0) > 1024) {
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }
  const parsed = reportSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }

  const reporter = contributorPseudonym(session.user.id);
  const token = communityTipToken();
  if (!reporter || !token) {
    console.error("[community-tip] reports disabled: auth secret or Strapi token missing");
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  if (!allowReport(reporter)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  let response: Response;
  try {
    response = await fetch(
      `${STRAPI_URL}/api/community-tips/${encodeURIComponent(parsed.data.documentId)}/report`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: "{}",
        cache: "no-store",
      }
    );
  } catch {
    console.error("[community-tip] Strapi unreachable");
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }

  // 404 = not published (already reported, or never was). Same answer as
  // success: there is nothing more the reader can do, and it reveals nothing.
  if (response.ok || response.status === 404) {
    return NextResponse.json({ ok: true });
  }
  console.error(`[community-tip] Strapi rejected report: ${response.status}`);
  return NextResponse.json({ error: "unavailable" }, { status: 502 });
}
