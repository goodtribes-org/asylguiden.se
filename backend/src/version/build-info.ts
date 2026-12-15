import { readFileSync } from "node:fs";

/**
 * Which build is running (#112). The Dockerfile writes build-info.json from the
 * GIT_SHA build-arg CI passes in, and points BUILD_INFO_FILE at it. Only the
 * commit and the build time are exposed — never env or dependency versions.
 * Without the file (local dev, or an image built without the arg) the commit is
 * "dev".
 */
export interface BuildInfo {
  commit: string;
  builtAt: string | null;
}

const DEV: BuildInfo = { commit: "dev", builtAt: null };
const COMMIT = /^[0-9a-f]{7,40}$/;

/** Keeps only a well-formed commit SHA and ISO timestamp; anything else falls back. */
export function parseBuildInfo(raw: unknown): BuildInfo {
  if (!raw || typeof raw !== "object") return DEV;
  const { commit, builtAt } = raw as Record<string, unknown>;
  const time = typeof builtAt === "string" ? new Date(builtAt) : null;
  return {
    commit: typeof commit === "string" && COMMIT.test(commit) ? commit : "dev",
    builtAt: time && !Number.isNaN(time.getTime()) ? time.toISOString() : null,
  };
}

export function readBuildInfo(file: string | undefined = process.env.BUILD_INFO_FILE): BuildInfo {
  if (!file) return DEV;
  try {
    return parseBuildInfo(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return DEV;
  }
}
