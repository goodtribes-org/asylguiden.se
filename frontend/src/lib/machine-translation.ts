/**
 * Whether a locale's version of a piece of content must carry the
 * machine-translation notice (#16, criterion 4).
 *
 * Both flags are localized Strapi fields, so they describe this language
 * version only — reviewing the Persian never clears the notice on the Somali.
 * Only an explicit `true` counts: a missing `machineTranslated` is content
 * written by hand (the Swedish, or anything older than the field), and a
 * missing `humanReviewed` is "not reviewed".
 */
export function shouldShowMachineNotice(entry: {
  machineTranslated?: boolean | null;
  humanReviewed?: boolean | null;
}): boolean {
  return entry.machineTranslated === true && entry.humanReviewed !== true;
}

/**
 * Which wording a `machine-draft` status gets (#14). `machine-draft` provenance
 * marks a guide the collector extracted from an authority's page; that text
 * was compiled by machine, not translated, so "machine-translated" would be
 * wrong for it. Only a language version that really is a machine translation
 * (`machineTranslated === true`) keeps the machine-translated wording.
 */
export function machineDraftMessageKey(
  machineTranslated?: boolean | null,
): "machineDraft" | "machineExtracted" {
  return machineTranslated === true ? "machineDraft" : "machineExtracted";
}
