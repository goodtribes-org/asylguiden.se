import { NextResponse } from "next/server";
import { beaconRows, foreignOrigin, skipCounting } from "@/lib/analytics";
import { recordUsage } from "@/lib/analytics-db";
import { createKeyedLimiter } from "@/lib/rate-limit";

// Guide-page usage beacon (#41, beslutslogg #23): counts a guide view and the
// steps that scrolled into view. Aggregated on arrival — nothing is stored per
// request.
//
// Structural privacy rules for this file (analytics.test.ts checks them):
//  - never call auth() or read the session, never read cookies, never take a
//    user id — the middleware matcher already skips /api, so nothing upstream
//    attaches one either;
//  - never read the IP address or user agent, not even for rate limiting: the
//    cap below is ONE bucket for the whole process;
//  - never log the body.
//
// Always answers 204, counted or not, so a client learns nothing from it.

const MAX_REQUEST_BYTES = 4 * 1024;

// One bucket for every caller: caps database writes if someone scripts the
// endpoint, without telling one visitor from another.
const limiter = createKeyedLimiter({ capacity: 400, refillPerSecond: 40, maxKeys: 1 });

const done = () => new NextResponse(null, { status: 204 });

export async function POST(request: Request) {
  if (skipCounting(request.headers) || foreignOrigin(request.headers)) return done();
  if (!limiter.take("all").allowed) return done();

  const text = await request.text().catch(() => "");
  if (!text || text.length > MAX_REQUEST_BYTES) return done();

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return done();
  }

  const rows = beaconRows(body);
  if (rows) recordUsage(rows);
  return done();
}
