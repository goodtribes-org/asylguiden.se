"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { dateLocale } from "@/lib/dates";

/**
 * Offline reading (#113), the page's half; the policy itself is in public/sw.js.
 *
 * - Registers the service worker only after the `load` event, so it never
 *   competes with the page for a slow connection (#40), and only in production
 *   builds (a worker in `next dev` would serve stale code).
 * - Asks the worker to keep this locale's offline page.
 * - After a client-side navigation, and for the first page of a visit (loaded
 *   before the worker ran), tells the worker the URL: those pages never pass
 *   through a navigation request, so it would otherwise not store them.
 *   Skipped when the reader has asked the browser to save data.
 * - Shows "offline – you are reading a copy saved on <date>" when the worker
 *   answered this page from its cache.
 */

const SW_URL = `/sw.js?v=${encodeURIComponent(process.env.NEXT_PUBLIC_SW_VERSION ?? "dev")}`;

/** The reader asked the browser to save data: store nothing beyond what they load. */
function saveData(): boolean {
  return Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
}

function ask<T>(worker: ServiceWorker, message: object): Promise<T | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 3000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data as T);
    };
    worker.postMessage(message, [channel.port2]);
  });
}

/** Ask the active worker something; null without one (first visit, unsupported, dev). */
export async function askServiceWorker<T>(message: object): Promise<T | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const worker = navigator.serviceWorker.controller;
  return worker ? ask<T>(worker, message) : null;
}

export function OfflineSupport() {
  const t = useTranslations("offline");
  const locale = useLocale();
  const pathname = usePathname();
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const firstPath = useRef(pathname);

  // Register after load, then keep this locale's offline page ready.
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    // A page loaded before the worker controlled it was not stored on the way in.
    const controlled = Boolean(navigator.serviceWorker.controller);
    const register = () => {
      navigator.serviceWorker
        .register(SW_URL, { scope: "/" })
        .then(() => navigator.serviceWorker.ready)
        .then((registration) => {
          registration.active?.postMessage({ type: "prepare-offline", locale });
          if (!controlled && !saveData()) {
            registration.active?.postMessage({ type: "save-page", url: window.location.href });
          }
        })
        .catch(() => {
          // No worker means no offline copies; the site works exactly as before.
        });
    };
    if (document.readyState === "complete") {
      register();
      return;
    }
    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, [locale]);

  // Was this page answered from the worker's cache?
  useEffect(() => {
    let cancelled = false;
    askServiceWorker<{ cachedAt: string | null }>({ type: "status", url: window.location.href }).then(
      (answer) => {
        if (!cancelled && answer?.cachedAt) setCachedAt(answer.cachedAt);
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Store pages reached by client-side navigation.
  useEffect(() => {
    if (pathname === firstPath.current) return;
    firstPath.current = "";
    if (saveData() || !navigator.onLine) return;
    navigator.serviceWorker?.controller?.postMessage({ type: "save-page", url: window.location.href });
  }, [pathname]);

  const date = cachedAt ? new Date(cachedAt) : null;
  const formatted =
    date && !Number.isNaN(date.getTime())
      ? new Intl.DateTimeFormat(dateLocale(locale), { dateStyle: "long", timeStyle: "short" }).format(date)
      : null;

  // Always mounted, so the notice is announced when it appears (#40).
  return (
    <div role="status" className="print:hidden">
      {formatted && (
        <p className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900">
          {t("savedVersion", { date: formatted })}
        </p>
      )}
    </div>
  );
}
