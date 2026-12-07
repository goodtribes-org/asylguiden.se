import { prisma } from "@/lib/prisma";
import { statCategory, statDay, type ChatStatRecorder } from "./stats";

/**
 * Writes chat statistics to the frontend database (table "ChatStat"): one row
 * per day, kind and category, counted up atomically so replicas do not race.
 * Fire-and-forget: a failed write is logged by class name only and never
 * affects the chat answer.
 */
export const recordChatStat: ChatStatRecorder = (kind, category) => {
  const day = statDay(Date.now());
  const cat = statCategory(category);
  prisma.$executeRaw`
    INSERT INTO "ChatStat" ("day", "kind", "category", "count")
    VALUES (${day}::date, ${kind}, ${cat}, 1)
    ON CONFLICT ("day", "kind", "category") DO UPDATE SET "count" = "ChatStat"."count" + 1`.catch((err: unknown) => {
    const errorClass = err instanceof Error ? err.name : typeof err;
    console.error(`[chat] ${JSON.stringify({ event: "chat_stat_failed", errorClass })}`);
  });
};
