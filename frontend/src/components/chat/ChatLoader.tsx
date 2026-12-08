"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Loads the chat in the browser only. The conversation lives in this tab's
 * sessionStorage, which the server cannot see; rendering it on the server
 * would mean an empty list followed by a hydration mismatch. The chat needs
 * JavaScript to work at all (docs/accessibility-performance.md), so nothing
 * is lost by skipping server rendering here.
 */
export const ChatLoader = dynamic(() => import("./ChatWindow").then((m) => m.ChatWindow), {
  ssr: false,
  loading: () => <Skeleton className="h-32 w-full" />,
});
