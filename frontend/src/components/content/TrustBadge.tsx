import { useTranslations } from "next-intl";
import { Languages, ShieldCheck, TriangleAlert, Users, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { machineDraftMessageKey } from "@/lib/machine-translation";
import type { VerificationStatus } from "@/types";

/**
 * The one visual treatment of `verificationStatus` (#38), used on every
 * surface that shows content: guide and concept pages (via ProvenanceNotice),
 * search hits and community tips. Do not grow a second variant somewhere else —
 * consistency across surfaces is the point.
 *
 * Every state carries three channels, never colour alone: an icon, a colour and
 * a text label. The icon is decorative (`aria-hidden`) because the label beside
 * it is the text alternative. Shape is a fourth channel: community content has
 * a dashed border, official content a solid one, so the two stay apart in
 * greyscale too.
 *
 * Colours are Tailwind's 50 backgrounds with 800/900 text: all four pairs are
 * well above 4.5:1 (#40). Layout uses gap and logical properties only, so the
 * icon follows the writing direction in RTL locales.
 */

export const TRUST_MESSAGE_KEY: Record<VerificationStatus, string> = {
  verified: "verified",
  "needs-review": "needsReview",
  community: "community",
  "machine-draft": "machineDraft",
};

const STYLE: Record<VerificationStatus, { icon: LucideIcon; className: string }> = {
  verified: {
    icon: ShieldCheck,
    className: "border-solid border-green-700 bg-green-50 text-green-900",
  },
  "needs-review": {
    icon: TriangleAlert,
    className: "border-solid border-yellow-700 bg-yellow-50 text-yellow-900",
  },
  community: {
    icon: Users,
    className: "border-dashed border-amber-700 bg-amber-50 text-amber-900",
  },
  "machine-draft": {
    icon: Languages,
    className: "border-dotted border-slate-600 bg-slate-50 text-slate-900",
  },
};

/**
 * The message key for a status. `machine-draft` has two wordings (#14): the
 * machine-translated one only when this language version is a machine
 * translation, otherwise "compiled by machine from the authority's page".
 */
export function trustMessageKey(status: VerificationStatus, machineTranslated?: boolean | null): string {
  return status === "machine-draft" ? machineDraftMessageKey(machineTranslated) : TRUST_MESSAGE_KEY[status];
}

/** Unknown values read as "needs review" — never as verified. */
export function normalizeStatus(status: VerificationStatus | string | null | undefined): VerificationStatus {
  return status && status in STYLE ? (status as VerificationStatus) : "needs-review";
}

export function TrustBadge({
  status,
  machineTranslated,
  size = "sm",
  className,
}: {
  status: VerificationStatus | string | null | undefined;
  /** This language version is a machine translation (#16); picks the machine-draft wording. */
  machineTranslated?: boolean | null;
  size?: "sm" | "md";
  className?: string;
}) {
  const t = useTranslations("trust");
  const key = normalizeStatus(status);
  const { icon: Icon, className: tone } = STYLE[key];

  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-md border-2 font-semibold",
        size === "sm" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-sm",
        tone,
        className
      )}
    >
      <Icon aria-hidden="true" className={cn("shrink-0", size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4")} />
      <span className="min-w-0 break-words">{t(`${trustMessageKey(key, machineTranslated)}.label`)}</span>
    </span>
  );
}

/**
 * "X people found this helpful" (#38). A number only — never a list, never a
 * name. Shown on community tips only, and kept visually below the community
 * label: on official content a count would turn into a comparison between
 * content types, which is the opposite of what the label is for.
 */
export function HelpfulCount({ count }: { count?: number | null }) {
  const t = useTranslations("trust");
  if (!count || count < 1) return null;
  return <p className="mt-2 text-xs text-gray-600">{t("helpful", { count })}</p>;
}
