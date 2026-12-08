"use client";

import { useEffect } from "react";

/**
 * Anonymous usage counting for a guide page (#41, beslutslogg #21): one
 * "guide viewed" and, per step, "this step scrolled into view". Renders nothing.
 *
 *  - Same-origin only (/api/analytics), never a third party.
 *  - `credentials: "omit"`: no cookie travels with it, so the server could not
 *    link a count to a signed-in user even by mistake.
 *  - No id of any kind — not in a cookie, not in storage, not in memory. The
 *    set of seen steps lives in this component and is gone with the page.
 *  - Nothing at all is sent when the browser has Do-Not-Track or Global Privacy
 *    Control on. The server checks the same headers.
 *  - Steps are sent as a set, in no order: a count per step, not a journey.
 */

/** Same id as JourneyMap's stepAnchor(); not imported so the server component stays out of the client bundle. */
const stepAnchor = (key: string) => `step-${key}`;

type PrivacyNavigator = Navigator & { globalPrivacyControl?: boolean };

function optedOut(): boolean {
  const nav = navigator as PrivacyNavigator;
  const win = window as Window & { doNotTrack?: string };
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1" || win.doNotTrack === "1";
}

function send(body: object) {
  fetch("/api/analytics", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "omit",
    keepalive: true,
    cache: "no-store",
  }).catch(() => {
    // Counting is best-effort; a failure is not the reader's problem.
  });
}

export function GuideUsageBeacon({
  guideDocumentId,
  locale,
  stepKeys,
}: {
  guideDocumentId: string;
  locale: string;
  stepKeys: string[];
}) {
  // A stable dependency: the array prop is a new object on every render.
  const keyList = stepKeys.join("\n");

  useEffect(() => {
    if (optedOut()) return;

    send({ locale, guide: guideDocumentId, view: true });

    const keys = keyList ? keyList.split("\n") : [];
    if (keys.length === 0 || typeof IntersectionObserver === "undefined") return;

    const seen = new Set<string>();
    const sent = new Set<string>();
    const byElement = new Map<Element, string>();

    // A step counts once it crosses the middle of the screen — tall steps never
    // fit a "50% visible" threshold, and a step that only flashed past while
    // scrolling should not count.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = byElement.get(entry.target);
          if (key && entry.isIntersecting) {
            seen.add(key);
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "-40% 0px -40% 0px" },
    );
    for (const key of keys) {
      const el = document.getElementById(stepAnchor(key));
      if (el) {
        byElement.set(el, key);
        observer.observe(el);
      }
    }

    // Sent when the reader leaves (tab hidden, page closed, or navigating away
    // inside the app) — only the steps not already sent.
    const flush = () => {
      const fresh = [...seen].filter((k) => !sent.has(k));
      if (fresh.length === 0) return;
      fresh.forEach((k) => sent.add(k));
      send({ locale, guide: guideDocumentId, steps: fresh });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);

    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [guideDocumentId, locale, keyList]);

  return null;
}
