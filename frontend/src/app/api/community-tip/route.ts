import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { TIP_BODY_MAX, tipSubmissionSchema } from "@/lib/community-tip-schema";
import {
  STRAPI_URL,
  communityTipToken,
  contributorPseudonym,
  createRateLimiter,
} from "@/lib/community-tip-server";
import { maskPii } from "@/lib/pii";

/**
 * Submit a community tip (#35). POST only: this route creates, it never reads,
 * updates or deletes a tip.
 *
 * The browser never talks to Strapi for this. The route checks the session
 * (the middleware matcher does not cover /api), validates, rate-limits and
 * forwards with a server-side token; the Public role in Strapi needs no
 * permission on `community-tip` at all. Strapi's own controller then makes the
 * tip a draft with moderationStatus=pending and verificationStatus=community,
 * whatever this route sends — nothing submitted is public until a moderator
 * publishes it.
 *
 * Personal data the scrubber recognises (#36) is masked HERE, before the tip
 * leaves this process: the unmasked text never reaches Strapi's database. The
 * form has already warned the writer and let them rephrase; this is the net
 * under that, not a guarantee — names, for one, cannot be detected, and the
 * moderator must assume something was missed.
 *
 * The tip text is never logged, here or on failure.
 */


/** Raw request size cap, checked before parsing. The body field itself is ≤ 2000 chars. */
const MAX_REQUEST_BYTES = 16 * 1024;

// Per contributor: 5 an hour, 20 a day.
const allowHourly = createRateLimiter(5, 60 * 60 * 1000);
const allowDaily = createRateLimiter(20, 24 * 60 * 60 * 1000);

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_REQUEST_BYTES) {
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }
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

  const parsed = tipSubmissionSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const tip = parsed.data;

  // A filled honeypot gets the same answer as a real submission, so a bot
  // learns nothing — but nothing is stored.
  if (tip.website) {
    return NextResponse.json({ ok: true }, { status: 201 });
  }

  // Derived from the session, never from the request body.
  const contributor = contributorPseudonym(session.user.id);
  const token = communityTipToken();
  if (!contributor || !token) {
    console.error("[community-tip] submission disabled: auth secret or Strapi token missing");
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }

  if (!allowHourly(contributor) || !allowDaily(contributor)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // Mask before storage (#36). The tokens are longer than some of what they
  // replace, so check the limit again on what will actually be stored.
  const body = maskPii(tip.body).text;
  if (body.length > TIP_BODY_MAX) {
    return NextResponse.json({ error: "too_long" }, { status: 400 });
  }

  let response: Response;
  try {
    response = await fetch(`${STRAPI_URL}/api/community-tips`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        data: {
          body,
          locale: tip.locale,
          guideDocumentId: tip.guideDocumentId,
          stepKey: tip.stepKey,
          submittedByUserId: contributor,
        },
      }),
      cache: "no-store",
    });
  } catch {
    console.error("[community-tip] Strapi unreachable");
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }

  if (response.status === 400) {
    // The guide or step does not exist (or is not published) in this locale.
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  if (!response.ok) {
    // Status only — never the payload, which contains the tip.
    console.error(`[community-tip] Strapi rejected submission: ${response.status}`);
    return NextResponse.json({ error: "unavailable" }, { status: 502 });
  }

  return NextResponse.json({ ok: true }, { status: 201 });
}
