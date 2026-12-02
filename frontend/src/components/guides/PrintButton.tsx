"use client";

import { Printer } from "lucide-react";

/** Opens the browser's print dialog, which also covers "save as PDF". */
export function PrintButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 print:hidden"
    >
      <Printer aria-hidden="true" className="h-4 w-4" />
      {label}
    </button>
  );
}
