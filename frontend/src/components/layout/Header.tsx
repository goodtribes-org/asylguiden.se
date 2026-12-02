"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Menu, X } from "lucide-react";
import { useId, useState } from "react";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { CountrySwitcher, type CountryOption } from "./CountrySwitcher";
import { useContentBase } from "@/hooks/useCountry";

export function Header({ countries }: { countries: CountryOption[] }) {
  const t = useTranslations("common");
  const locale = useLocale();
  // Content links keep the URL's country; account links do not carry one.
  const base = useContentBase();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuId = useId();

  const navLinks = [
    { href: base, label: t("home") },
    { href: `${base}/categories`, label: t("categories") },
    { href: `${base}/guides`, label: t("guides") },
    { href: `${base}/concepts`, label: t("concepts") },
    { href: `${base}/search`, label: t("search") },
  ];

  return (
    <header className="print:hidden sticky top-0 z-40 w-full border-b border-gray-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
        {/* Logo */}
        <Link
          href={base}
          className="flex items-center gap-2 text-xl font-bold text-primary-700"
        >
          {t("siteName")}
        </Link>

        {/* Desktop nav */}
        <nav className="hidden md:flex items-center gap-6">
          {navLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="text-sm font-medium text-gray-700 hover:text-primary-600 transition-colors"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        {/* Right side */}
        <div className="hidden md:flex items-center gap-3">
          <CountrySwitcher countries={countries} />
          <LanguageSwitcher />
          <Link
            href={`/${locale}/login`}
            className="text-sm font-medium text-gray-700 hover:text-primary-600 transition-colors"
          >
            {t("login")}
          </Link>
          <Link
            href={`/${locale}/bookmarks`}
            className="text-sm font-medium text-gray-700 hover:text-primary-600 transition-colors"
          >
            {t("bookmarks")}
          </Link>
        </div>

        {/* Mobile menu button. A disclosure: the label stays "Menu" and
            aria-expanded carries the state, so it is read in the reader's
            language rather than a hard-coded English "Toggle menu". */}
        <button
          type="button"
          className="md:hidden p-2"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label={t("menu")}
          aria-expanded={mobileMenuOpen}
          aria-controls={mobileMenuId}
        >
          {mobileMenuOpen ? (
            <X aria-hidden="true" className="h-6 w-6" />
          ) : (
            <Menu aria-hidden="true" className="h-6 w-6" />
          )}
        </button>
      </div>

      {/* Mobile menu */}
      {mobileMenuOpen && (
        <div
          id={mobileMenuId}
          className="md:hidden border-t border-gray-200 bg-white px-4 py-4"
          onKeyDown={(e) => {
            if (e.key === "Escape") setMobileMenuOpen(false);
          }}
        >
          <nav className="flex flex-col gap-3">
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-base font-medium text-gray-700 hover:text-primary-600 py-2"
                onClick={() => setMobileMenuOpen(false)}
              >
                {link.label}
              </Link>
            ))}
            <hr className="my-2" />
            <Link
              href={`/${locale}/login`}
              className="text-base font-medium text-gray-700 hover:text-primary-600 py-2"
              onClick={() => setMobileMenuOpen(false)}
            >
              {t("login")}
            </Link>
            <Link
              href={`/${locale}/bookmarks`}
              className="text-base font-medium text-gray-700 hover:text-primary-600 py-2"
              onClick={() => setMobileMenuOpen(false)}
            >
              {t("bookmarks")}
            </Link>
            <div className="pt-2 flex flex-wrap gap-2">
              <CountrySwitcher countries={countries} />
              <LanguageSwitcher />
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
