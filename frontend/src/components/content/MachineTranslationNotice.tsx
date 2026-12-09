import { useTranslations } from "next-intl";
import { shouldShowMachineNotice } from "@/lib/machine-translation";
import { cn } from "@/lib/utils";
import { TrustBadge } from "./TrustBadge";

/**
 * Tells the reader that this language version was machine translated and no
 * one who reads the language has checked it yet (#16, criterion 4).
 *
 * Driven by the localized `machineTranslated`/`humanReviewed` fields, not by
 * `provenance.verificationStatus`: provenance is shared by every locale, so it
 * cannot say that the Persian is a machine translation while the Swedish is
 * not. Reuses the `machine-draft` badge and wording so the state looks the same
 * everywhere it appears. Layout uses gap and logical properties only, so it
 * reads correctly in RTL locales.
 */
export function MachineTranslationNotice({
  machineTranslated,
  humanReviewed,
  className = "mb-8",
}: {
  machineTranslated?: boolean | null;
  humanReviewed?: boolean | null;
  className?: string;
}) {
  const t = useTranslations("trust");

  if (!shouldShowMachineNotice({ machineTranslated, humanReviewed })) {
    return null;
  }

  return (
    <aside className={cn("rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm", className)}>
      <TrustBadge status="machine-draft" machineTranslated size="md" />
      <p className="mt-2 text-gray-700">{t("machineDraft.meaning")}</p>
    </aside>
  );
}
