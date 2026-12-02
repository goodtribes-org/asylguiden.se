"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import type { ConceptTip } from "@/lib/concept-linking";

/**
 * An inline concept mark (#32): a button in the running text that discloses a
 * short definition and a link to the concept's page.
 *
 * A disclosure, not a hover tooltip — hover does not exist on a phone, and a
 * `title` attribute is neither reachable by touch nor read out consistently.
 * - Click / Enter / Space toggles; keyboard focus also opens it.
 * - The definition is always in the DOM (hidden when closed) and wired with
 *   `aria-describedby`, so a screen reader announces it on focus.
 * - Escape closes it and puts focus back on the term, so the reader keeps their
 *   place in the text — that is the point of explaining terms inline.
 * - The panel is positioned with logical properties (`start-0`), so it opens
 *   towards the reading direction in RTL locales too.
 *
 * Styled as a dotted underline rather than a link: a link promises leaving the
 * page, which this does not.
 */
export function ConceptTooltip({
  tip,
  readMoreLabel,
  children,
}: {
  tip: ConceptTip;
  readMoreLabel: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const panelId = useId();
  const definitionId = useId();

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }

  return (
    <span
      ref={wrapperRef}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          close(true);
        }
      }}
      // Close once focus leaves the term and its panel (Tab past the link).
      onBlur={(e) => {
        if (!wrapperRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-describedby={definitionId}
        onClick={() => setOpen((o) => !o)}
        // Keyboard focus opens it; a mouse or touch focus is followed by the
        // click, which would otherwise immediately close it again.
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) setOpen(true);
        }}
        className="inline cursor-help rounded-sm bg-transparent p-0 text-inherit underline decoration-primary-500 decoration-dotted decoration-2 underline-offset-4 hover:decoration-solid focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        style={{ font: "inherit" }}
      >
        <bdi>{children}</bdi>
      </button>
      <span
        id={panelId}
        hidden={!open}
        className="absolute start-0 top-full z-30 mt-2 block w-72 max-w-[80vw] rounded-lg border border-gray-200 bg-white p-3 text-start text-sm font-normal not-italic leading-snug text-gray-700 shadow-lg print:hidden"
      >
        <span className="block font-semibold text-gray-900">
          <bdi>{tip.term}</bdi>
        </span>
        <span id={definitionId} className="mt-1 block">
          {tip.shortDefinition}
        </span>
        <Link
          href={tip.href}
          className="mt-2 inline-block font-medium text-primary-700 underline hover:text-primary-800"
        >
          {readMoreLabel}
        </Link>
      </span>
    </span>
  );
}
