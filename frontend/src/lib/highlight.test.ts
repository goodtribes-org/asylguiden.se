import { test } from "node:test";
import assert from "node:assert/strict";
import { HIGHLIGHT_POST, HIGHLIGHT_PRE, highlightHtml } from "./highlight.ts";

test("user text cannot become markup", () => {
  const formatted = `<img src=x onerror=alert(1)> ${HIGHLIGHT_PRE}kön${HIGHLIGHT_POST} "a" & 'b'`;
  assert.equal(
    highlightHtml(formatted),
    '&lt;img src=x onerror=alert(1)&gt; <mark class="bg-yellow-200">kön</mark> &quot;a&quot; &amp; &#39;b&#39;',
  );
});

test("falls back to the plain text, escaped", () => {
  assert.equal(highlightHtml(undefined, "<b>x</b>"), "&lt;b&gt;x&lt;/b&gt;");
});

test("unbalanced markers never leave a tag open or stray", () => {
  assert.equal(highlightHtml(`${HIGHLIGHT_POST}a${HIGHLIGHT_PRE}b`), 'a<mark class="bg-yellow-200">b</mark>');
});
