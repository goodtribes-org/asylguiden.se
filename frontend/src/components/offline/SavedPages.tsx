"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { askServiceWorker } from "@/components/layout/OfflineSupport";
import { Button } from "@/components/ui/Button";

type SavedPage = { path: string; title: string; cachedAt: string | null };

/**
 * The pages saved on this device in the current language, newest first, and a
 * "try again" button (#113). The list comes from the service worker; without
 * one (no JavaScript, first visit) only the explanation above it shows.
 *
 * Plain <a> links on purpose: a client-side navigation would ask the server
 * for data first and fail; a full navigation is answered by the worker.
 */
export function SavedPages() {
  const t = useTranslations("offline");
  const locale = useLocale();
  const [pages, setPages] = useState<SavedPage[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    askServiceWorker<{ pages: SavedPage[] }>({ type: "list-pages", locale }).then((answer) => {
      if (!cancelled) setPages(answer?.pages ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [locale]);

  return (
    <>
      <p className="mt-6">
        <Button type="button" onClick={() => window.location.reload()}>
          {t("retry")}
        </Button>
      </p>
      {pages !== null && (
        <section className="mt-8" aria-labelledby="saved-pages-heading">
          <h2 id="saved-pages-heading" className="text-lg font-semibold text-gray-900">
            {t("savedHeading")}
          </h2>
          {pages.length === 0 ? (
            <p className="mt-2 text-gray-700">{t("savedNone")}</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {pages.map((page) => (
                <li key={page.path}>
                  <a href={page.path} className="text-primary-700 underline hover:text-primary-800">
                    {page.title}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
