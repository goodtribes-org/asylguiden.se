/**
 * Shorter queries to retry with when a search finds nothing (#88).
 *
 * Meilisearch v1.6 relaxes a query only by dropping words from its END
 * (`matchingStrategy: last`), so the FIRST word always has to match. A question
 * that starts with a word no document contains — "skillnad samordningsnummer
 * och personnummer", "hur blir man folkbokförd", "ansöka om personnummer" —
 * therefore finds nothing, however well the rest of it matches. Retrying
 * without the leading words covers the other end. Each retry still goes through
 * Meilisearch's own `last` strategy, so between them every run of consecutive
 * words starting at some position is tried.
 *
 * Returns the suffixes longest first: the first one with hits is the closest to
 * what was typed. Capped, because the query is user input and each suffix is
 * one more search.
 */
export const MAX_FALLBACK_SEARCHES = 8;

export function fallbackQueries(query: string, max = MAX_FALLBACK_SEARCHES): string[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const suffixes: string[] = [];
  for (let start = 1; start < words.length && suffixes.length < max; start++) {
    suffixes.push(words.slice(start).join(" "));
  }
  return suffixes;
}
