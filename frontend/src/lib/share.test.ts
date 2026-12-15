/**
 * Tests for the share and plain-text helpers (#114). Run with
 * `npm run test --workspace=frontend`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { blocksToText, guideAsPlainText, shareData, textDirection } from "./share.ts";

const url = "https://example.test/sv/se/guides/personnummer";

test("share data is title, summary and link", () => {
  assert.deepEqual(shareData({ title: "Personnummer", summary: "Så får du ett.", url }), {
    title: "Personnummer",
    text: "Personnummer\nSå får du ett.",
    url,
  });
});

test("an empty summary is left out, not sent as an empty line", () => {
  assert.equal(shareData({ title: " Titel ", summary: "  ", url }).text, "Titel");
  assert.equal(shareData({ title: "Titel", summary: null, url }).text, "Titel");
});

test("a long summary is cut at a word, the link never", () => {
  const summary = "ord ".repeat(100);
  const data = shareData({ title: "T", summary, url }, 50);
  const cut = data.text.split("\n")[1];
  assert.ok(cut.length <= 51, cut);
  assert.ok(cut.endsWith("ord…"), cut);
  assert.equal(data.url, url);
});

test("RTL text keeps its characters and order; direction comes from the locale", () => {
  const data = shareData({ title: "رقم الهوية", summary: "كيف تحصل عليه.", url });
  assert.equal(data.text, "رقم الهوية\nكيف تحصل عليه.");
  assert.equal(textDirection("ar"), "rtl");
  assert.equal(textDirection("fa"), "rtl");
  assert.equal(textDirection("sv"), "ltr");
  assert.equal(textDirection("ti"), "ltr");
  assert.equal(textDirection(undefined), "ltr");
});

test("blocks become plain lines, list items prefixed", () => {
  const blocks = [
    { type: "paragraph", children: [{ text: "Ta med " }, { type: "link", children: [{ text: "passet" }] }, { text: "." }] },
    { type: "list", children: [{ type: "list-item", children: [{ text: "ett" }] }, { type: "list-item", children: [{ text: " " }] }] },
    { type: "paragraph", children: [{ text: "" }] },
  ];
  assert.equal(blocksToText(blocks), "Ta med passet.\n- ett");
  assert.equal(blocksToText(undefined), "");
});

const labels = {
  step: (n: number) => `Steg ${n}`,
  totalTime: "Total tid",
  authority: "Myndighet",
  phone: "Telefon",
  estimatedTime: "Tid",
  cost: "Kostnad",
  bring: "Ta med",
  warning: "Viktigt",
  link: "Länk",
};

test("guide as plain text: numbered steps, one fact per line, link last", () => {
  const text = guideAsPlainText(
    {
      title: "Personnummer",
      summary: "Så får du ett.",
      estimatedTotalTime: "2 veckor",
      url,
      steps: [
        {
          title: "Boka besök",
          authority: { name: "Skatteverket", phone: "0771-567 567" },
          estimatedTime: "1 dag",
          requiredDocuments: [{ label: "Pass", description: "giltigt" }, { label: " " }],
          warningNote: "Gå inte utan pass.",
          actionUrl: "https://skatteverket.se/boka",
        },
        { title: "Vänta", cost: "0 kr" },
      ],
    },
    labels
  );
  assert.equal(
    text,
    [
      "Personnummer\nSå får du ett.\nTotal tid: 2 veckor",
      "Steg 1: Boka besök\nMyndighet: Skatteverket\nTelefon: 0771-567 567\nTid: 1 dag\nTa med:\n- Pass — giltigt\nViktigt: Gå inte utan pass.\nLänk: https://skatteverket.se/boka",
      "Steg 2: Vänta\nKostnad: 0 kr",
      url,
    ].join("\n\n")
  );
});

test("guide as plain text without a link or steps is just the header", () => {
  assert.equal(guideAsPlainText({ title: "T", steps: [] }, labels), "T");
});
