import { AlertTriangle } from "lucide-react";

/**
 * A step's `warningNote` — the "do not do X before Y" line.
 *
 * Prominent, but deliberately amber rather than red and confined to the step it
 * belongs to: a guide where every step shouts is read like one where none do.
 * The text is editorial and rendered as-is; this component only decides where
 * and how loudly it shows.
 */
export function StepWarning({ label, note }: { label: string; note: string }) {
  return (
    <div
      role="note"
      className="mt-4 flex gap-3 rounded-md border border-amber-300 border-s-4 border-s-amber-500 bg-amber-50 p-3 text-amber-950 print:bg-white"
    >
      <AlertTriangle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
      <p className="text-sm">
        <strong className="font-semibold">{label}: </strong>
        {note}
      </p>
    </div>
  );
}
