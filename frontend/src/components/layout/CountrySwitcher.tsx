"use client";

import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { useCountry } from "@/hooks/useCountry";
import { COUNTRY_COOKIE, COUNTRY_COOKIE_MAX_AGE, isCountryCode } from "@/lib/countries";
import { cn } from "@/lib/utils";

/**
 * Remember the choice for the next visit. The cookie holds the code and
 * nothing else, and only decides where a URL without a country is sent; what a
 * page shows is always decided by its URL.
 */
function rememberCountry(code: string) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COUNTRY_COOKIE}=${code}; Path=/; Max-Age=${COUNTRY_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
}

function readRememberedCountry(): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${COUNTRY_COOKIE}=([^;]*)`));
  return match && isCountryCode(match[1]) ? match[1] : null;
}

/**
 * Routes that make sense in any country. Anything else — an article, a guide —
 * is one country's content, so switching from it lands on the new country's
 * home page instead of a page that does not exist there.
 */
export type CountryOption = { code: string; name: string };

const PORTABLE_ROUTES = new Set(["search", "categories"]);

/**
 * Country picker, next to the LanguageSwitcher and following its pattern.
 * Countries are named in the reader's language, never shown as flags.
 * Choosing a country never changes the language, and vice versa (#31).
 *
 * Only active countries are offered: listing countries the site has no content
 * for would be a promise it cannot keep. Names are resolved on the server
 * (see [locale]/layout.tsx) so the server and browser ICU data cannot disagree
 * and break hydration.
 */
export function CountrySwitcher({ countries }: { countries: CountryOption[] }) {
  const t = useTranslations("country");
  const urlCountry = useCountry();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Pages without a country in the URL (login, bookmarks) show the remembered
  // choice. Read after mount so server and client render the same markup.
  const [remembered, setRemembered] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Syncing from an external source (the cookie) after mount, so the server
    // render and the first client render agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRemembered(readRememberedCountry());
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const current = urlCountry ?? remembered;
  const currentName = countries.find((c) => c.code === current)?.name;

  function switchCountry(code: string) {
    rememberCountry(code);
    setRemembered(code);
    setOpen(false);

    if (!urlCountry) return; // Account page: nothing country-scoped to swap.

    // /<locale>/<country>/<route…>
    const segments = pathname.split("/");
    const route = segments.slice(3);
    if (route[0] && PORTABLE_ROUTES.has(route[0])) {
      segments[2] = code;
      router.push(`${segments.join("/")}${window.location.search}`);
    } else {
      router.push(`/${segments[1]}/${code}`);
    }
  }

  return (
    <div
      ref={ref}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          ref.current?.querySelector("button")?.focus();
        }
      }}
    >
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg hover:bg-gray-100 transition-colors"
        aria-expanded={open}
      >
        <MapPin aria-hidden="true" className="h-4 w-4" />
        {/* Visible name stays part of the accessible name (WCAG 2.5.3);
            an aria-label would have replaced it. */}
        <span className="sr-only">{t("change")}: </span>
        <span>{currentName ?? t("label")}</span>
      </button>
      {open && (
        <div className="absolute end-0 top-full mt-1 w-44 rounded-lg border border-gray-200 bg-white py-1 shadow-lg z-50">
          {countries.map(({ code, name }) => (
            <button
              key={code}
              type="button"
              aria-current={code === current ? "true" : undefined}
              onClick={() => switchCountry(code)}
              className={cn(
                "block w-full px-4 py-2 text-start text-sm hover:bg-gray-50 transition-colors",
                code === current && "bg-primary-50 text-primary-700 font-medium"
              )}
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
