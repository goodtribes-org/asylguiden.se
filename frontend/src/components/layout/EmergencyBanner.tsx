"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, X } from "lucide-react";
import type { EmergencyBanner as EmergencyBannerData } from "@/types";

/**
 * Site-wide urgent notice, edited in Strapi on the homepage single type (#34)
 * or, for one country only, on that Country entry (#79 — see CountryNotices).
 *
 *  - Announced by screen readers (`role="status"`, polite) without moving
 *    focus away from whatever the reader is doing.
 *  - Never colour alone: an icon and a visible label carry the meaning too.
 *  - Dismissible for the browser session only. A permanent "don't show again"
 *    would make the channel useless the next time it is needed, so a new
 *    session — or a changed message — shows it again.
 *  - When the text is in another language than the page (the reader's locale
 *    had no active banner and the source locale's is shown), that is said
 *    plainly, and the text is marked up with its own `lang`.
 */

const STORAGE_KEY = "asylguiden.emergencyBanner.dismissed";

/** Short, stable fingerprint of the message, so a new message shows again. */
function fingerprint(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return String(hash);
}

/**
 * Only plain links: site-relative paths and http(s)/mailto/tel URLs. The URL is
 * typed by an editor, and a `javascript:` URL would run script on click.
 */
function safeHref(url: string | undefined): string | null {
  const value = url?.trim();
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  return /^(https?:|mailto:|tel:)/i.test(value) ? value : null;
}

function languageName(code: string, inLocale: string): string {
  try {
    return new Intl.DisplayNames([inLocale], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function EmergencyBanner({
  banner,
  children,
}: {
  banner: EmergencyBannerData & { locale: string };
  /** Shown under the message — the country's emergency numbers (#79). */
  children?: React.ReactNode;
}) {
  const t = useTranslations("emergencyBanner");
  const pageLocale = useLocale();
  const [dismissed, setDismissed] = useState(false);
  const id = fingerprint(banner.message);

  useEffect(() => {
    try {
      // Reading storage is only possible after hydration; the banner renders
      // on the server first so it is never missing for readers without JS.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (sessionStorage.getItem(STORAGE_KEY) === id) setDismissed(true);
    } catch {
      // Storage unavailable (private mode, blocked): keep showing it.
    }
  }, [id]);

  if (dismissed) return null;

  const href = safeHref(banner.linkUrl);
  const isExternal = href !== null && !href.startsWith("/");
  const otherLanguage = banner.locale !== pageLocale;

  const dismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(STORAGE_KEY, id);
    } catch {
      // Not remembered across reloads then; dismissing still works now.
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="print:hidden border-b-4 border-amber-500 bg-amber-50 text-amber-950"
    >
      <div className="mx-auto flex max-w-6xl items-start gap-3 px-4 py-3">
        <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{t("label")}</p>
          {otherLanguage && (
            <p className="text-sm text-amber-900">
              {t("otherLanguage", { language: languageName(banner.locale, pageLocale) })}
            </p>
          )}
          <p
            lang={otherLanguage ? banner.locale : undefined}
            dir="auto"
            className="mt-1 whitespace-pre-line"
          >
            {banner.message}
          </p>
          {href && (
            <a
              href={href}
              lang={otherLanguage ? banner.locale : undefined}
              dir="auto"
              {...(isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              className="mt-1 inline-block font-medium underline underline-offset-2 hover:text-amber-800"
            >
              {banner.linkText?.trim() || href}
            </a>
          )}
          {children}
        </div>
        <button
          type="button"
          onClick={dismiss}
          className="shrink-0 rounded p-1 text-amber-900 hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
          aria-label={t("dismiss")}
          title={t("dismiss")}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
