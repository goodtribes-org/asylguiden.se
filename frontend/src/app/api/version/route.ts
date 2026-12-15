import { NextResponse } from "next/server";
import { readBuildInfo } from "@/lib/build-info";

// GET /api/version (#112): the commit this image was built from and when, so a
// deploy can be verified from outside. Public and read-only; exposes nothing else.
// Dynamic so it is read in the running container, not frozen at `next build`
// (which runs before the build info exists).
export const dynamic = "force-dynamic";

let info: ReturnType<typeof readBuildInfo> | undefined;

export function GET() {
  info ??= readBuildInfo();
  return NextResponse.json(info, { headers: { "Cache-Control": "no-store" } });
}
