/**
 * Guide steps are localized (beslutslogg 28): every locale has its own steps,
 * and Swedish is the source. A locale's version normally has the same steps
 * as sv — same keys, same order — in its own language. Two things can still
 * differ, and both must degrade safely:
 *
 *  - A locale's version has **no steps** (created without them, or a
 *    translation that has not run). The reader gets the Swedish steps rather
 *    than a guide with no path, marked with `lang` so it is not read out as
 *    their language.
 *  - A locale's version has **other keys** than sv. Progress (#33), reports
 *    (#37) and tips (#35) are keyed by step key, not by locale, so a key that
 *    is not in the locale's steps is simply not counted there.
 *
 * No imports, so it runs under `node --test` unchanged.
 */

/** Locales to read a guide's steps from, in order: the reader's, then the source. */
export function stepLocales(locale: string, defaultLocale: string): string[] {
  return locale === defaultLocale ? [locale] : [locale, defaultLocale];
}

/** Non-empty step keys, in step order. */
export function stepKeysOf(steps: ReadonlyArray<{ key?: unknown }> | null | undefined): string[] {
  return (steps ?? []).map((s) => s?.key).filter((k): k is string => typeof k === "string" && k !== "");
}

/**
 * The steps to show for a guide read in `locale`: its own when it has any,
 * else those of the source locale. `stepsLocale` is the locale the steps are
 * written in, so the page can mark a fallback with `lang`.
 */
export function pickSteps<S>(
  own: { steps?: S[] | null; locale: string },
  source: { steps?: S[] | null; locale: string } | null
): { steps: S[]; stepsLocale: string } {
  if ((own.steps ?? []).length > 0 || !source || (source.steps ?? []).length === 0) {
    return { steps: own.steps ?? [], stepsLocale: own.locale };
  }
  return { steps: source.steps ?? [], stepsLocale: source.locale };
}
