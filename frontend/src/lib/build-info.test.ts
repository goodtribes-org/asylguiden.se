import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseBuildInfo, readBuildInfo } from "./build-info.ts";

const SHA = "815d4bc0a1b2c3d4e5f60718293a4b5c6d7e8f90";

test("without a build-info file the commit is dev", () => {
  assert.deepEqual(readBuildInfo(undefined), { commit: "dev", builtAt: null });
  assert.deepEqual(readBuildInfo(join(tmpdir(), "no-such-build-info.json")), { commit: "dev", builtAt: null });
});

test("reads the commit and build time the Dockerfile writes", () => {
  const file = join(mkdtempSync(join(tmpdir(), "build-info-")), "build-info.json");
  writeFileSync(file, JSON.stringify({ commit: SHA, builtAt: "2026-12-15T10:00:00.000Z" }));
  assert.deepEqual(readBuildInfo(file), { commit: SHA, builtAt: "2026-12-15T10:00:00.000Z" });
});

test("only a commit SHA and a timestamp get through, nothing else", () => {
  const info = parseBuildInfo({ commit: SHA, builtAt: "2026-12-15T10:00:00Z", env: { SECRET: "x" } });
  assert.deepEqual(Object.keys(info).sort(), ["builtAt", "commit"]);
  assert.deepEqual(parseBuildInfo({ commit: "<script>", builtAt: "yesterday" }), { commit: "dev", builtAt: null });
  assert.deepEqual(parseBuildInfo("garbage"), { commit: "dev", builtAt: null });
});

test("a malformed file falls back to dev", () => {
  const file = join(mkdtempSync(join(tmpdir(), "build-info-")), "build-info.json");
  writeFileSync(file, "{not json");
  assert.deepEqual(readBuildInfo(file), { commit: "dev", builtAt: null });
});
