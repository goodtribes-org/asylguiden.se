#!/usr/bin/env node
//
// Apply Prisma migrations for the user-account database before the frontend
// starts. Run by docker-entrypoint.sh on every container start.
//
// The database predates migrations: it was created with `prisma db push`, so it
// may hold the app's tables without any `_prisma_migrations` history. The first
// migration, 0_init, is therefore a BASELINE — exactly the schema as it was
// when migrations were introduced. This script decides, under a lock, which of
// these cases it is looking at:
//
//   0_init recorded                     → `prisma migrate deploy` (normal case)
//   all app tables, no 0_init record    → compare against the 0_init
//                                         fingerprint; if equal, mark 0_init
//                                         applied, then `migrate deploy`
//   no app tables, empty schema         → `prisma migrate deploy`
//   no app tables, other tables present → the database is shared (in
//                                         production Strapi's tables live in the
//                                         same database), which `migrate deploy`
//                                         refuses (P3005). Apply 0_init in one
//                                         transaction, mark it applied, deploy.
//   anything else (some app tables, or
//   tables that differ from 0_init)     → DRIFT: log an error, change nothing.
//
// It never throws the app off its feet: every failure is logged and the script
// exits, and the entrypoint starts the server regardless. A database the script
// does not recognise is left exactly as it found it, for ops to look at.
//
// It never prints DATABASE_URL. Prisma's own output names host and database,
// never the password.
//
// Usage:
//   node scripts/migrate-on-start.mjs                       # what the container runs
//   node scripts/migrate-on-start.mjs --print-fingerprint   # regenerate the baseline file
//
// Env: DATABASE_URL (required), SKIP_DB_MIGRATIONS=true to skip entirely,
//      PRISMA_CLI to point at the prisma CLI entry (set in the Docker image).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const prismaDir = path.resolve(here, "../prisma");
const schemaPath = path.join(prismaDir, "schema.prisma");
const baselinePath = path.join(prismaDir, "baseline-0_init.json");

const BASELINE = "0_init";
// Tables owned by the 0_init baseline. Strapi's tables may share the database;
// they are never looked at or touched.
const APP_TABLES = ["User", "Account", "Session", "VerificationToken", "Bookmark"];
// Our own advisory lock, serialising replicas through the decide-and-baseline
// step. Must differ from the key `prisma migrate` takes internally (72707369),
// or the CLI child would wait on the lock its parent holds.
const LOCK_KEY = 4_179_303_311n;
const LOCK_WAIT_MS = 60_000;

const log = (msg) => console.log(`[db-migrate] ${msg}`);
const fail = (msg) => console.error(`[db-migrate] ERROR: ${msg}`);

function prismaCliEntry() {
  if (process.env.PRISMA_CLI) return process.env.PRISMA_CLI;
  return createRequire(import.meta.url).resolve("prisma/build/index.js");
}

// Run the prisma CLI. Output is passed straight through. Returns true on exit 0.
function prisma(args, input) {
  const res = spawnSync(process.execPath, [prismaCliEntry(), ...args, "--schema", schemaPath], {
    stdio: [input === undefined ? "ignore" : "pipe", "inherit", "inherit"],
    input,
    env: { ...process.env, CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1" },
  });
  if (res.error) fail(`could not run prisma ${args[0]} ${args[1] ?? ""}: ${res.error.message}`);
  return res.status === 0;
}

// The structure of the app tables, as sorted comparable lines. Schema names
// are stripped so the same tables in another schema compare equal.
async function fingerprint(db) {
  const cols = await db.$queryRaw`
    SELECT c.relname AS t, a.attname AS c, format_type(a.atttypid, a.atttypmod) AS type,
           a.attnotnull AS notnull, pg_get_expr(d.adbin, d.adrelid) AS dflt
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE n.nspname = current_schema() AND c.relname = ANY(${APP_TABLES})
      AND a.attnum > 0 AND NOT a.attisdropped`;
  const idx = await db.$queryRaw`
    SELECT tablename AS t, indexname AS i, indexdef AS def
    FROM pg_indexes
    WHERE schemaname = current_schema() AND tablename = ANY(${APP_TABLES})`;
  const cons = await db.$queryRaw`
    SELECT c.relname AS t, k.conname AS k, k.contype::text AS type, pg_get_constraintdef(k.oid) AS def
    FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relname = ANY(${APP_TABLES})`;
  const unqualify = (s) => s.replace(/ ON (?:"[^"]+"|[A-Za-z_][\w$]*)\./g, " ON ");
  return [
    ...cols.map((r) => `column ${r.t}.${r.c} ${r.type}${r.notnull ? " NOT NULL" : ""}${r.dflt ? ` DEFAULT ${r.dflt}` : ""}`),
    ...idx.map((r) => `index ${r.t}.${r.i} ${unqualify(r.def)}`),
    ...cons.map((r) => `constraint ${r.t}.${r.k} ${r.type} ${r.def}`),
  ].sort();
}

async function inspect(db) {
  const present = (
    await db.$queryRaw`
      SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND c.relname = ANY(${APP_TABLES})`
  ).map((r) => r.t);
  const [{ others }] = await db.$queryRaw`
    SELECT count(*)::int AS others FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p', 'v', 'm')
      AND c.relname <> ALL(${[...APP_TABLES, "_prisma_migrations"]})`;
  const [{ hasHistory }] = await db.$queryRaw`
    SELECT to_regclass(quote_ident(current_schema()) || '._prisma_migrations') IS NOT NULL AS "hasHistory"`;
  let baselineRecorded = false;
  if (hasHistory) {
    const rows = await db.$queryRawUnsafe(
      `SELECT 1 FROM "_prisma_migrations" WHERE migration_name = $1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL`,
      BASELINE,
    );
    baselineRecorded = rows.length > 0;
  }
  return { present, others, hasHistory, baselineRecorded };
}

async function acquireLock(db) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const [{ ok }] = await db.$queryRaw`SELECT pg_try_advisory_lock(${LOCK_KEY}) AS ok`;
    if (ok) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

// Decide and act. Returns true when the database ends up fully migrated.
async function migrate(db) {
  const s = await inspect(db);

  if (s.baselineRecorded) {
    log("migration history found; applying pending migrations");
    return prisma(["migrate", "deploy"]);
  }

  if (s.present.length === APP_TABLES.length) {
    if (s.hasHistory) {
      fail(`_prisma_migrations exists but holds no applied ${BASELINE}, while the app tables exist. Not touching it.`);
      return false;
    }
    const expected = JSON.parse(readFileSync(baselinePath, "utf8"));
    const actual = await fingerprint(db);
    const missing = expected.filter((l) => !actual.includes(l));
    const extra = actual.filter((l) => !expected.includes(l));
    if (missing.length || extra.length) {
      fail(`existing tables do not match migration ${BASELINE}; NOT baselining or migrating. Differences:`);
      for (const l of missing) fail(`  expected, missing: ${l}`);
      for (const l of extra) fail(`  present, not expected: ${l}`);
      return false;
    }
    log(`existing tables match ${BASELINE} (created by db push); recording it as applied`);
    return prisma(["migrate", "resolve", "--applied", BASELINE]) && prisma(["migrate", "deploy"]);
  }

  if (s.present.length > 0) {
    fail(`only some app tables exist (${s.present.join(", ")}); NOT migrating.`);
    return false;
  }

  if (s.others === 0 || s.hasHistory) {
    log("no app tables; creating them with migrate deploy");
    return prisma(["migrate", "deploy"]);
  }

  // Shared database: other tables, none of ours, no history. `migrate deploy`
  // would refuse with P3005, so apply the baseline as one transaction ourselves.
  log(`no app tables in a non-empty schema (${s.others} other tables); applying ${BASELINE} in one transaction`);
  const sql = readFileSync(path.join(prismaDir, "migrations", BASELINE, "migration.sql"), "utf8");
  return (
    prisma(["db", "execute", "--stdin"], `BEGIN;\n${sql}\nCOMMIT;\n`) &&
    prisma(["migrate", "resolve", "--applied", BASELINE]) &&
    prisma(["migrate", "deploy"])
  );
}

async function main() {
  const printFingerprint = process.argv.includes("--print-fingerprint");
  if (!printFingerprint && /^(1|true|yes)$/i.test(process.env.SKIP_DB_MIGRATIONS ?? "")) {
    log("SKIP_DB_MIGRATIONS is set; skipping");
    return 0;
  }
  if (!process.env.DATABASE_URL) {
    log("DATABASE_URL is not set; skipping");
    return 0;
  }

  let PrismaClient;
  try {
    ({ PrismaClient } = await import("@prisma/client"));
  } catch (e) {
    fail(`cannot load @prisma/client: ${e.message}`);
    return 1;
  }
  // One connection, so the session-level advisory lock and the reads share it.
  let url;
  try {
    url = new URL(process.env.DATABASE_URL);
  } catch {
    fail("DATABASE_URL is not a valid URL");
    return 1;
  }
  url.searchParams.set("connection_limit", "1");
  const db = new PrismaClient({ datasourceUrl: url.toString() });

  try {
    if (printFingerprint) {
      console.log(JSON.stringify(await fingerprint(db), null, 2));
      return 0;
    }
    if (!(await acquireLock(db))) {
      fail(`another instance held the migration lock for ${LOCK_WAIT_MS / 1000}s; skipping`);
      return 1;
    }
    const ok = await migrate(db);
    if (ok) log("database is up to date");
    else fail("migration did not complete; starting the app on the current schema. Ops must look at this.");
    return ok ? 0 : 1;
  } catch (e) {
    // Prisma errors carry host/database, not the password; keep just the message.
    fail(`${e.code ?? e.name}: ${String(e.message).split("\n").filter(Boolean).pop()}`);
    return 1;
  } finally {
    await db.$disconnect().catch(() => {});
  }
}

process.exitCode = await main();
