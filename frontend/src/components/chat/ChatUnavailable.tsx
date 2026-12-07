import Link from "next/link";
import { useTranslations } from "next-intl";

/**
 * Shown while the chat is switched off (no API key configured, the state in
 * production until ops adds one) — on page load, or when a request comes back
 * with the route's "unavailable" 503. Points to the parts of the site that do
 * work instead of leaving a dead end.
 */
export function ChatUnavailable({ base }: { base?: string }) {
  const t = useTranslations("chat");
  return (
    <div role="status" className="rounded-lg border border-gray-300 bg-gray-50 p-6">
      <h2 className="text-lg font-semibold text-gray-900">{t("unavailableTitle")}</h2>
      <p className="mt-2 text-gray-700">{t("unavailableBody")}</p>
      {base && (
        <p className="mt-4 flex flex-wrap gap-3">
          <Link
            href={`${base}/guides`}
            className="inline-block rounded-lg bg-primary-600 px-4 py-2 font-medium text-white hover:bg-primary-700"
          >
            {t("browseGuides")}
          </Link>
          <Link
            href={`${base}/search`}
            className="inline-block rounded-lg border border-primary-600 px-4 py-2 font-medium text-primary-700 hover:bg-primary-50"
          >
            {t("searchInstead")}
          </Link>
        </p>
      )}
    </div>
  );
}
