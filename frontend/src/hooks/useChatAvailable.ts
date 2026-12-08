"use client";

import { useEffect, useState } from "react";

/**
 * Whether the chat is switched on (#28), for showing its link in the header.
 *
 * Asked at runtime rather than decided in the layout: the layout is rendered
 * statically at build time, when the API key is never present, so a
 * server-side check there would hide the link for good. The answer is a tiny
 * JSON that the browser caches for five minutes. Until it arrives, and on any
 * failure, the link stays hidden — a link to a chat that does not work is
 * worse than no link.
 */
export function useChatAvailable(): boolean {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/chat", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { available?: unknown } | null) => setAvailable(body?.available === true))
      .catch(() => {
        // Offline, aborted or blocked: keep the link hidden.
      });
    return () => controller.abort();
  }, []);

  return available;
}
