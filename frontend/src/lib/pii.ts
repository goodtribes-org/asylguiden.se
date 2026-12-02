/**
 * Detection and masking of personal data in free text (#36).
 *
 * The ONE scrubber for the site: community tips use it now, and the chat
 * (#29) is meant to use it rather than grow a second one that drifts. It has no
 * imports so it runs unchanged in the browser (live warning in the tip form),
 * on the server (masking before anything is stored) and under `node --test`.
 *
 * What it can and cannot do — keep this in mind when relying on it:
 *  - It finds FORMATTED identifiers: personnummer and samordningsnummer,
 *    Migrationsverket case/dossier numbers, phone numbers, e-mail addresses and
 *    street addresses that look like Swedish street addresses or follow an
 *    "address" keyword.
 *  - It does NOT find names. Nothing separates "Anna Svensson" from two other
 *    words. That is why the form warns in words and why moderation is the
 *    real control: a moderator must assume this missed something.
 *
 * Digits are normalised before matching. Users writing Arabic or Persian often
 * type numbers with Arabic-Indic (٠-٩) or Persian (۰-۹) digits, and `\d` in a
 * JavaScript regex matches only 0-9 — a personnummer written ۹۰۰۱۰۱-۱۲۳۴ would
 * otherwise sail through a scrubber that looks right in Swedish tests.
 * Normalisation is one UTF-16 unit for one, so match offsets in the normalised
 * text are offsets in the original, and masking applies to what the user wrote.
 */

export type PiiKind = "personalNumber" | "caseNumber" | "phone" | "email" | "address";

export interface PiiMatch {
  kind: PiiKind;
  /** Offsets in the ORIGINAL text, end exclusive. */
  start: number;
  end: number;
}

/** What a masked span is replaced with. Neutral, so a moderator sees what was there. */
export const PII_MASK: Record<PiiKind, string> = {
  personalNumber: "[personnummer]",
  caseNumber: "[ärendenummer]",
  phone: "[telefonnummer]",
  email: "[e-post]",
  address: "[adress]",
};

/** The zero of each run of ten decimal digits that is mapped to 0-9. */
const DIGIT_ZEROS = [
  0x0660, // Arabic-Indic ٠-٩
  0x06f0, // Extended Arabic-Indic (Persian, Urdu) ۰-۹
  0xff10, // Fullwidth ０-９ (East Asian keyboards, some phone IMEs)
];

/** Dash and space variants folded to ASCII so separators match one pattern. */
const DASHES = /[‐-―−⁃﹘﹣－]/g;
const SPACES = /[  -   　]/g;

/**
 * Same-length copy of `text` with non-Latin decimal digits as 0-9, dash
 * variants as `-` and space variants as ` `.
 */
export function normalizeDigits(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const zero = DIGIT_ZEROS.find((z) => code >= z && code <= z + 9);
    out += zero === undefined ? text[i] : String(code - zero);
  }
  return out.replace(DASHES, "-").replace(SPACES, " ");
}

/** Luhn check over a 10-digit YYMMDDNNNC string. */
function luhnValid(tenDigits: string): boolean {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(tenDigits[i]) * (i % 2 === 0 ? 2 : 1);
    if (n > 9) n -= 9;
    sum += n;
  }
  return sum % 10 === 0;
}

/** Month 01-12 and day 01-31, or 61-91 for a samordningsnummer (day + 60). */
function plausibleDate(mm: string, dd: string): boolean {
  const month = Number(mm);
  const day = Number(dd);
  if (month < 1 || month > 12) return false;
  return (day >= 1 && day <= 31) || (day >= 61 && day <= 91);
}

// `(?<![\d])` / `(?![\d])` instead of \b: \b treats Arabic letters as
// non-word characters inconsistently, and a number glued to Arabic text has
// no ASCII word boundary at all.
const PERSONAL_NUMBER = /(?<!\d)(?:19|20)?(\d{2})(\d{2})(\d{2})([-+ ]?)(\d{4})(?!\d)/g;

/** Public authority switchboards: a tip pointing to them is the point, not a leak. */
const PUBLIC_NUMBERS = new Set([
  "0771235235", // Migrationsverket
  "0771567567", // Skatteverket
  "0771524524", // Försäkringskassan
  "0771416416", // Arbetsförmedlingen
  "0771737300", // Kronofogden
  "11414", // Polisen
  "1177", // Vårdguiden
  "112",
]);

// +46 / 0046 / 0 followed by 7-11 more digits in groups, or any +country number.
const PHONE =
  /(?<![\d+])(?:(?:\+|00)\d{1,3}[ -]?(?:\(0\))?[ -]?|0)\d{1,4}(?:[ -]?\d{1,4}){1,5}(?!\d)/g;

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;

// Words that announce a case number, in the languages the site serves (sv, en,
// ar, fa, ti, so, uk). Followed by up to ~25 characters, then the number.
const CASE_KEYWORDS = [
  "dossier\\w*",
  "ärende\\w*",
  "arende\\w*",
  "beslut\\w*nummer",
  "case\\s*(?:no|nr|number|id)",
  "file\\s*(?:no|nr|number)",
  "lma",
  "uansökan",
  "رقم\\s*(?:الملف|القضية|الطلب|الدوسيه)",
  "شماره\\s*(?:پرونده|درخواست)",
  "پرونده",
  "ملف",
  "номер\\s*справи",
  "справ[аиі]",
  "lambarka\\s*(?:kiiska|faylka)",
  "ቁጽሪ\\s*ፋይል",
];
const CASE_NUMBER = new RegExp(
  `(?:${CASE_KEYWORDS.join("|")})[^\\d\\n]{0,25}(\\d[\\d -]{3,16}\\d)`,
  "giu",
);
// Migrationsverket's own formats, without a keyword: 1-2 digits, dash, 6-7 digits.
const BARE_CASE_NUMBER = /(?<![\d-])\d{1,2}-\d{6,7}(?![\d-])/g;

// "Storgatan 12", "Kungsvägen 3B", "Ringvägen 14 lgh 1102".
// Not "plan" or "väg": "betalningsplan 2026" is not an address.
const STREET_SUFFIXES =
  "gatan|gata|vägen|gränd|gränden|torget|torg|allén|allé|stigen|backen|leden|platsen|stråket|esplanaden";
const STREET = new RegExp(
  `[\\p{L}-]{2,}(?:${STREET_SUFFIXES})\\s+\\d{1,4}(?:\\s?[A-Za-z](?!\\p{L}))?(?:,?\\s*(?:lgh|lägenhet)\\s*\\d{3,4})?(?:,?\\s*\\d{3}\\s?\\d{2}(?:\\s+\\p{Lu}\\p{Ll}+)?)?`,
  "gu",
);
// An "address" keyword followed closely by something with a number in it, for
// addresses the street pattern cannot read (Arabic script, other countries).
// Punctuation ends the span: "rätt adress, det tar 3 dagar" is not an address.
const ADDRESS_KEYWORDS = ["adress", "address", "عنوان", "عنواني", "نشانی", "آدرس", "адреса", "адрес", "cinwaan", "ኣድራሻ"];
const ADDRESS_AFTER_KEYWORD = new RegExp(
  `(?:${ADDRESS_KEYWORDS.join("|")})\\s*[:：]?\\s*([^\\n.;,!?،؛]{0,25}?\\d{1,5}[a-zA-Z]?)`,
  "giu",
);

function collect(
  normalised: string,
  pattern: RegExp,
  kind: PiiKind,
  accept: (m: RegExpExecArray) => boolean = () => true,
  group = 0,
): PiiMatch[] {
  const found: PiiMatch[] = [];
  pattern.lastIndex = 0;
  for (let m = pattern.exec(normalised); m; m = pattern.exec(normalised)) {
    if (m[0].length === 0) {
      pattern.lastIndex++;
      continue;
    }
    if (!accept(m)) continue;
    const text = m[group];
    const start = group === 0 ? m.index : m.index + m[0].lastIndexOf(text);
    found.push({ kind, start, end: start + text.length });
  }
  return found;
}

/**
 * Every personal-data span found in `text`, sorted, non-overlapping (where two
 * overlap the earlier, then longer, one wins).
 */
export function detectPii(text: string): PiiMatch[] {
  const s = normalizeDigits(text);

  const all = [
    ...collect(s, EMAIL, "email"),
    ...collect(s, PERSONAL_NUMBER, "personalNumber", (m) => {
      const [, yy, mm, dd, sep, last4] = m;
      if (!plausibleDate(mm, dd)) return false;
      // The check digit tells a personnummer from a phone number; a written
      // separator is strong enough on its own (a mistyped number is still a
      // number someone should not publish).
      return luhnValid(`${yy}${mm}${dd}${last4}`) || sep === "-" || sep === "+";
    }),
    // At least five digits: "ärendet tar 3 - 6 veckor" is a duration.
    ...collect(s, CASE_NUMBER, "caseNumber", (m) => m[1].replace(/\D/g, "").length >= 5, 1),
    ...collect(s, BARE_CASE_NUMBER, "caseNumber"),
    ...collect(s, PHONE, "phone", (m) => {
      const digits = m[0].replace(/\D/g, "");
      const national = digits.replace(/^(?:0046|46)/, "0");
      if (PUBLIC_NUMBERS.has(digits) || PUBLIC_NUMBERS.has(national)) return false;
      // 8-15 digits: shorter is a price, a year or a form number.
      return digits.length >= 8 && digits.length <= 15;
    }),
    ...collect(s, STREET, "address"),
    ...collect(s, ADDRESS_AFTER_KEYWORD, "address", () => true, 1),
  ];

  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const result: PiiMatch[] = [];
  for (const match of all) {
    const last = result[result.length - 1];
    if (last && match.start < last.end) continue;
    result.push(match);
  }
  return result;
}

/** The kinds of personal data found, deduplicated, in first-seen order. */
export function piiKinds(matches: PiiMatch[]): PiiKind[] {
  return [...new Set(matches.map((m) => m.kind))];
}

/**
 * `text` with every detected span replaced by its PII_MASK token. Applied on
 * the server before a tip is stored, so the unmasked text never reaches the
 * database.
 */
export function maskPii(text: string): { text: string; matches: PiiMatch[] } {
  const matches = detectPii(text);
  let out = "";
  let cursor = 0;
  for (const m of matches) {
    out += text.slice(cursor, m.start) + PII_MASK[m.kind];
    cursor = m.end;
  }
  out += text.slice(cursor);
  return { text: out, matches };
}
