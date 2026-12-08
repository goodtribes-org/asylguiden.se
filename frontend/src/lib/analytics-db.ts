import { prisma } from "@/lib/prisma";
import { usageWeek, type UsageRow } from "./analytics";

/**
 * Counts usage rows into the frontend database (table "UsageStat", #41): one
 * counter per week, kind, locale, subject and detail, incremented atomically so
 * replicas do not race. Same pattern as the chat's ChatStat (#29).
 *
 * Fire-and-forget: a failed write is logged by class name only — never the row,
 * which may carry a guide or step id — and never affects the page.
 */
export function recordUsage(rows: UsageRow[]): void {
  if (rows.length === 0) return;
  const week = usageWeek(Date.now());
  for (const row of rows) {
    prisma.$executeRaw`
      INSERT INTO "UsageStat" ("week", "kind", "locale", "subject", "detail", "count")
      VALUES (${week}::date, ${row.kind}, ${row.locale}, ${row.subject}, ${row.detail}, 1)
      ON CONFLICT ("week", "kind", "locale", "subject", "detail")
      DO UPDATE SET "count" = "UsageStat"."count" + 1`.catch((err: unknown) => {
      const errorClass = err instanceof Error ? err.name : typeof err;
      console.error(`[usage] ${JSON.stringify({ event: "usage_stat_failed", errorClass })}`);
    });
  }
}
