/**
 * Tests for the PII scrubber (#36). Run with `npm run test --workspace=frontend`
 * (Node's built-in runner; Node ≥ 22.18 strips the types itself).
 *
 * Every identifier is tested in Latin digits AND in Arabic-Indic (٠-٩) and
 * Persian (۰-۹) digits, inside Swedish, Arabic, Persian and Latin-transcribed
 * text: a test that only uses 811228-9874 proves nothing for the people this
 * site is for.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectPii, maskPii, normalizeDigits, piiKinds, type PiiKind } from "./pii.ts";

const ARABIC = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";
const toArabic = (s: string) => s.replace(/\d/g, (d) => ARABIC[Number(d)]);
const toPersian = (s: string) => s.replace(/\d/g, (d) => PERSIAN[Number(d)]);
const SCRIPTS = [
  ["latin", (s: string) => s],
  ["arabic-indic", toArabic],
  ["persian", toPersian],
] as const;

function kinds(text: string): PiiKind[] {
  return piiKinds(detectPii(text));
}

/** Assert `value`, written in each digit system inside `template`, is found as `kind` and masked away. */
function assertCaught(template: (v: string) => string, value: string, kind: PiiKind) {
  for (const [name, write] of SCRIPTS) {
    const written = write(value);
    const text = template(written);
    assert.deepEqual(kinds(text), [kind], `${name}: ${text}`);
    const masked = maskPii(text).text;
    assert.ok(!masked.includes(written), `${name}: still contains ${written}: ${masked}`);
    assert.ok(!/[\d٠-٩۰-۹]{4}/.test(masked), `${name}: digits left in ${masked}`);
  }
}

test("normalizeDigits keeps length and maps Arabic-Indic and Persian digits", () => {
  const input = `${ARABIC} ${PERSIAN} ０９ 12–34`;
  const out = normalizeDigits(input);
  assert.equal(out.length, input.length);
  assert.equal(out, "0123456789 0123456789 09 12-34");
});

test("personnummer: 10 and 12 digits, with and without separator", () => {
  for (const pnr of ["811228-9874", "8112289874", "19811228-9874", "198112289874", "811228+9874"]) {
    assertCaught((v) => `Mitt personnummer är ${v} om ni undrar.`, pnr, "personalNumber");
  }
});

test("samordningsnummer (day + 60)", () => {
  assertCaught((v) => `Jag fick samordningsnummer ${v} förra veckan.`, "701063-2391", "personalNumber");
});

test("personnummer in Arabic, Persian and Latin-transcribed text", () => {
  assertCaught((v) => `رقمي الشخصي هو ${v} شكرا`, "811228-9874", "personalNumber");
  assertCaught((v) => `شماره شخصی من ${v} است`, "811228-9874", "personalNumber");
  assertCaught((v) => `Raqmi al-shakhsi ${v}, shukran`, "811228-9874", "personalNumber");
  // Glued to Arabic letters, no space.
  assertCaught((v) => `الرقم${v}هنا`, "811228-9874", "personalNumber");
});

test("case / dossier numbers after a keyword, in every language", () => {
  assertCaught((v) => `Mitt dossiernummer är ${v}.`, "12345678", "caseNumber");
  assertCaught((v) => `Ärendenummer: ${v}`, "4-123456", "caseNumber");
  assertCaught((v) => `My case number is ${v}`, "87654321", "caseNumber");
  assertCaught((v) => `رقم الملف ${v}`, "12345678", "caseNumber");
  assertCaught((v) => `شماره پرونده من ${v} است`, "12345678", "caseNumber");
  assertCaught((v) => `номер справи ${v}`, "12345678", "caseNumber");
  assertCaught((v) => `lambarka kiiska ${v}`, "12345678", "caseNumber");
  assertCaught((v) => `Mitt LMA-kort har nummer ${v}`, "123456789", "caseNumber");
});

test("bare Migrationsverket-style case number", () => {
  assertCaught((v) => `Jag har ärende ${v} hos dem`, "11-123456", "caseNumber");
  assertCaught((v) => `Skriv ${v} på blanketten`, "3-1234567", "caseNumber");
});

test("phone numbers", () => {
  for (const phone of ["070-123 45 67", "0701234567", "+46 70 123 45 67", "+46701234567", "0046 70 123 45 67", "08-123 456 78"]) {
    assertCaught((v) => `Ring mig på ${v} efter fem.`, phone, "phone");
  }
  assertCaught((v) => `اتصل بي على ${v}`, "0701234567", "phone");
  assertCaught((v) => `با من تماس بگیرید ${v}`, "+46 70 123 45 67", "phone");
});

test("e-mail addresses", () => {
  assert.deepEqual(kinds("Maila mig: anna.svensson+asyl@example.se tack"), ["email"]);
  assert.deepEqual(kinds("بريدي هو ali_99@mail.com شكرا"), ["email"]);
  assert.equal(maskPii("skriv till a.b@example.org").text, "skriv till [e-post]");
});

test("street addresses", () => {
  assert.deepEqual(kinds("Jag bor på Storgatan 12 och det är lugnt."), ["address"]);
  assert.equal(maskPii("Jag bor på Storgatan 12 och det är lugnt.").text, "Jag bor på [adress] och det är lugnt.");
  assert.deepEqual(kinds("Kom till Rinkebystråket 4B, lgh 1102, 163 73 Spånga"), ["address"]);
  assert.ok(!maskPii("Kom till Rinkebystråket 4B, lgh 1102, 163 73 Spånga").text.includes("1102"));
  assertCaught((v) => `عنواني: شارع الملك ${v}`, "12", "address");
  assertCaught((v) => `آدرس من خیابان آزادی ${v} است`, "45", "address");
});

test("false-alarm budget: useful facts in a tip are not flagged", () => {
  const tips = [
    // Authority switchboards are what a tip is for.
    "Ring Migrationsverket på 0771-235 235 tidigt på morgonen, då är kön kortast.",
    "Skatteverket: 0771-567 567. Försäkringskassan: 0771-524 524.",
    "Vid nödläge ring 112, för sjukvårdsråd 1177.",
    // Form numbers, fees, dates, opening hours, durations.
    "Fyll i blankett 140011 och betala avgiften 1 500 kr.",
    "Ansökan kostar 2000 kronor och tar 3-6 månader.",
    "Ärendet tar 3 - 6 veckor, ha tålamod.",
    "Kontoret i Solna har öppet 08:00–16:00, tisdag 2024-05-14 var det tomt.",
    "Jag väntade från 2023 till 2025 på beslut.",
    "Skicka det till rätt adress, det tar 3 dagar.",
    "Följ betalningsplan 2026 som de ger dig.",
    "يستغرق الطلب ٣-٦ أشهر والرسوم ١٥٠٠ كرونة.",
    "هزینه ۲۰۰۰ کرون است و ۳ ماه طول می‌کشد.",
  ];
  for (const tip of tips) {
    assert.deepEqual(detectPii(tip), [], tip);
    assert.equal(maskPii(tip).text, tip);
  }
});

test("a phone-shaped number that fails the check digit is a phone, not a personnummer", () => {
  assert.deepEqual(kinds("ring 0701234567"), ["phone"]);
});

test("several kinds in one text are all masked, rest untouched", () => {
  const text = "Hej! Mitt personnummer ۸۱۱۲۲۸-۹۸۷۴, ring 070-123 45 67 eller maila x@y.se. Kön är kortast på tisdagar.";
  const { text: masked, matches } = maskPii(text);
  assert.deepEqual(piiKinds(matches), ["personalNumber", "phone", "email"]);
  assert.equal(
    masked,
    "Hej! Mitt personnummer [personnummer], ring [telefonnummer] eller maila [e-post]. Kön är kortast på tisdagar.",
  );
});
