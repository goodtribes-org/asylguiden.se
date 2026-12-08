"use client";

import { useState, useEffect } from "react";
import { useLocale } from "next-intl";
import type { SearchOptions } from "@/lib/meilisearch";
import { useDebounce } from "./useDebounce";
import { useCountry } from "./useCountry";
import type { SearchResult } from "@/types";

// Deliberately does not import the Meilisearch client. This module is "use
// client", so anything it pulls in ships to the browser — including the search
// key — and the browser cannot reach Meilisearch's internal address anyway.
// /api/search runs the query on the server instead.
async function fetchSearch(
  query: string,
  options: SearchOptions,
  signal: AbortSignal,
) {
  const params = new URLSearchParams({
    q: query,
    locale: options.locale,
    page: String(options.page ?? 1),
    hitsPerPage: String(options.hitsPerPage ?? 5),
  });
  if (options.category) params.set("category", options.category);
  if (options.contentTypes?.length) params.set("type", options.contentTypes.join(","));
  if (options.country) params.set("country", options.country);

  const response = await fetch(`/api/search?${params}`, { signal });
  if (!response.ok) throw new Error(`search failed: ${response.status}`);
  return response.json() as Promise<{
    hits: SearchResult[];
    estimatedTotalHits: number;
  }>;
}

export function useSearch(query: string, options?: Partial<SearchOptions>) {
  const locale = useLocale();
  // Search follows the URL's country unless the caller overrides it (#31).
  const urlCountry = useCountry();
  const country = options?.country ?? urlCountry ?? undefined;
  const debouncedQuery = useDebounce(query, 300);
  // Arrays are compared by identity in effect dependencies; a fresh array per
  // render would refetch on every render.
  const contentTypesKey = options?.contentTypes?.join(",");
  const active = !!debouncedQuery && debouncedQuery.length >= 2;
  // Identifies the request the current inputs call for. State is only ever set
  // from a finished request and tagged with its key; loading is "the latest
  // answer is for some other request". Nothing is reset synchronously in the
  // effect, so there is no extra render per keystroke.
  const requestKey = JSON.stringify([
    debouncedQuery,
    locale,
    options?.category,
    country,
    contentTypesKey,
  ]);
  const [answer, setAnswer] = useState<{
    key: string;
    results: SearchResult[];
    totalHits: number;
    // "Search is unavailable" must never look like "no results" (#40): to this
    // audience, zero hits reads as "the information does not exist".
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    if (!active) return;

    // Aborting the request itself, not just ignoring its result: a fast typist
    // would otherwise leave a trail of in-flight queries running to completion.
    const controller = new AbortController();

    fetchSearch(
      debouncedQuery,
      { locale, hitsPerPage: 5, ...options, country },
      controller.signal,
    )
      .then((res) => {
        setAnswer({
          key: requestKey,
          results: res.hits,
          totalHits: res.estimatedTotalHits,
          isError: false,
        });
      })
      .catch((error) => {
        // An abort is this effect being superseded, not a failure.
        if (error?.name === "AbortError") return;
        setAnswer({ key: requestKey, results: [], totalHits: 0, isError: true });
      });

    return () => {
      controller.abort();
    };
    // requestKey covers every input the request depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  if (!active) return { results: [], isLoading: false, totalHits: 0, isError: false };

  const current = answer?.key === requestKey ? answer : null;
  return {
    results: current?.results ?? [],
    isLoading: !current,
    totalHits: current?.totalHits ?? 0,
    isError: current?.isError ?? false,
  };
}
