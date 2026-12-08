"use client";

import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter } from "next/navigation";
import { Globe } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { routing } from "@/i18n/routing";
import { cn } from "@/lib/utils";

// Endonyms — each language named in itself, not in Swedish.
// Must stay in step with routing.locales: an entry missing here renders as
// `undefined` in the switcher button.
const localeNames: Record<string, string> = {
  sv: "Svenska",
  en: "English",
  ar: "العربية",
  fa: "فارسی",
  ti: "ትግርኛ",
  so: "Soomaali",
  uk: "Українська",
};

export function LanguageSwitcher() {
  const locale = useLocale();
  const t = useTranslations("common");
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function switchLocale(newLocale: string) {
    // Replace the locale prefix in the pathname
    const segments = pathname.split("/");
    segments[1] = newLocale;
    router.push(segments.join("/"));
    setOpen(false);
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
      {/* No aria-label: it would hide the current language's name. The
          visible endonym plus a hidden prefix is read in full instead. */}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg hover:bg-gray-100 transition-colors"
        aria-expanded={open}
      >
        <Globe aria-hidden="true" className="h-4 w-4" />
        <span className="sr-only">{t("changeLanguage")}: </span>
        <span lang={locale}>{localeNames[locale]}</span>
      </button>
      {open && (
        <div className="absolute end-0 top-full mt-1 w-40 rounded-lg border border-gray-200 bg-white py-1 shadow-lg z-50">
          {routing.locales.map((l) => (
            <button
              key={l}
              type="button"
              // Each name is in its own language; lang lets a screen reader
              // switch voice instead of reading Arabic with a Swedish one.
              lang={l}
              dir={["ar", "fa"].includes(l) ? "rtl" : "ltr"}
              aria-current={l === locale ? "true" : undefined}
              onClick={() => switchLocale(l)}
              className={cn(
                "block w-full px-4 py-2 text-start text-sm hover:bg-gray-50 transition-colors",
                l === locale && "bg-primary-50 text-primary-700 font-medium"
              )}
            >
              {localeNames[l]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
