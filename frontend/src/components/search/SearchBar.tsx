"use client";

import { useState, useRef, useEffect, useId } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Search, X } from "lucide-react";
import { useSearch } from "@/hooks/useSearch";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { highlightHtml } from "@/lib/highlight";
import { TrustBadge } from "@/components/content/TrustBadge";
import { searchHitHref } from "@/lib/search-links";
import type { SearchResult } from "@/types";
import { useContentBase, useCountry } from "@/hooks/useCountry";

interface SearchBarProps {
  className?: string;
  autoFocus?: boolean;
}

export function SearchBar({ className, autoFocus }: SearchBarProps) {
  const t = useTranslations("search");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const country = useCountry();
  const base = useContentBase();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const { results, isLoading, totalHits, isError } = useSearch(query);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputId = useId();

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (query.trim()) {
      router.push(`${base}/search?q=${encodeURIComponent(query.trim())}`);
      setShowDropdown(false);
    }
  }

  const dropdownOpen = showDropdown && query.length >= 2;

  // One polite status line for screen readers, so the dropdown's state is
  // heard without moving focus. Never "assertive": that would cut the reader
  // off mid-word while they are still typing (#40).
  let status = "";
  if (query.length >= 2) {
    if (isLoading) status = t("searching");
    else if (isError) status = t("unavailable");
    else if (results.length > 0) status = t("resultCount", { count: totalHits });
    else status = t("noResults", { query });
  }

  return (
    <div
      ref={containerRef}
      className={cn("relative", className)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && dropdownOpen) {
          setShowDropdown(false);
          inputRef.current?.focus();
        }
      }}
      // Close once keyboard focus leaves the field and its results.
      onBlur={(e) => {
        if (!containerRef.current?.contains(e.relatedTarget as Node | null)) {
          setShowDropdown(false);
        }
      }}
    >
      {/* A plain GET form, so searching works even when JavaScript does not
          load (#40): the browser submits to the server-rendered results page.
          With JS, handleSubmit takes over and navigates client-side. */}
      <form role="search" action={`${base}/search`} method="get" onSubmit={handleSubmit}>
        <label htmlFor={inputId} className="sr-only">
          {tCommon("search")}
        </label>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="absolute start-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-500"
          />
          <input
            ref={inputRef}
            id={inputId}
            name="q"
            type="search"
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowDropdown(true);
            }}
            onFocus={() => query.length >= 2 && setShowDropdown(true)}
            placeholder={t("placeholder")}
            className="w-full ps-12 pe-10 py-3 rounded-full border border-gray-300 text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 [&::-webkit-search-cancel-button]:appearance-none"
            autoFocus={autoFocus}
          />
          {query && (
            <button
              type="button"
              aria-label={t("clear")}
              onClick={() => {
                setQuery("");
                setShowDropdown(false);
                inputRef.current?.focus();
              }}
              className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-gray-500 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
          )}
        </div>
      </form>

      <p role="status" className="sr-only">
        {dropdownOpen ? status : ""}
      </p>

      {/* Dropdown results */}
      {dropdownOpen && (
        <div
          className="absolute top-full mt-2 w-full rounded-lg border border-gray-200 bg-white shadow-xl z-50 overflow-hidden"
        >
          {isLoading ? (
            <div className="p-4 text-center text-sm text-gray-600">{t("searching")}</div>
          ) : isError ? (
            <div className="p-4 text-center text-sm">
              <p className="font-medium text-gray-900">{t("unavailable")}</p>
              <p className="mt-1 text-gray-600">{t("unavailableHint")}</p>
            </div>
          ) : results.length > 0 ? (
            <>
              {results.map((hit) => (
                <DropdownHit
                  key={hit._meilisearch_id}
                  hit={hit}
                  href={country ? searchHitHref(hit, locale, country) : null}
                  typeLabel={t(`types.${hit.contentType}`)}
                  onNavigate={() => setShowDropdown(false)}
                />
              ))}
              <Link
                href={`${base}/search?q=${encodeURIComponent(query)}`}
                className="block px-4 py-3 text-center text-sm text-primary-700 font-medium hover:bg-primary-50 transition-colors"
                onClick={() => setShowDropdown(false)}
              >
                {t("title")} <span aria-hidden="true" className="inline-block rtl:-scale-x-100">→</span>
              </Link>
            </>
          ) : (
            <div className="p-4 text-center text-sm text-gray-600">
              {t("noResults", { query })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const ROW_CLASS =
  "block px-4 py-3 border-b border-gray-100 last:border-b-0";

/** A hit whose type has no page yet is shown, but not as a link (see search-links.ts). */
function DropdownHit({
  hit,
  href,
  typeLabel,
  onNavigate,
}: {
  hit: SearchResult;
  href: string | null;
  typeLabel: string;
  onNavigate: () => void;
}) {
  const content = (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-gray-600">{typeLabel}</span>
        {/* Same badge as the results page (#38): a tip in the dropdown must
            not look like official content either. */}
        {hit.verificationStatus && (
          <TrustBadge status={hit.verificationStatus} machineTranslated={hit.machineTranslated} />
        )}
      </div>
      <p
        className="text-sm font-medium text-gray-900"
        dangerouslySetInnerHTML={{
          __html: highlightHtml(hit._formatted?.title, hit.title),
        }}
      />
      {hit._formatted?.summary && (
        <p
          className="text-xs text-gray-600 mt-1 line-clamp-1"
          dangerouslySetInnerHTML={{
            __html: highlightHtml(hit._formatted.summary),
          }}
        />
      )}
    </>
  );

  return href ? (
    <Link
      href={href}
      className={cn(ROW_CLASS, "hover:bg-gray-50 transition-colors")}
      onClick={onNavigate}
    >
      {content}
    </Link>
  ) : (
    <div className={ROW_CLASS}>{content}</div>
  );
}
