import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasMeaningfulChange, normalizeHtml } from './normalize';

/**
 * A page shaped like Migrationsverket's: navigation, a cookie banner, a
 * "last updated" stamp in the footer, and the process steps in a tab panel
 * that is aria-hidden in the static HTML.
 */
function page(opts: {
  steps?: string;
  stepHeading?: string;
  cookie?: string;
  updated?: string;
  nav?: string;
} = {}): string {
  const {
    steps = 'Du lämnar in ansökan på webben. Sedan kallas du till ett möte där vi tar foto och fingeravtryck. Beslutet skickas till dig.',
    stepHeading = 'Så går det till',
    cookie = 'Vi använder kakor för att förbättra webbplatsen.',
    updated = 'Senast uppdaterad: 2026-11-02',
    nav = '<a href="/">Start</a><a href="/kontakt">Kontakt</a>',
  } = opts;
  return `<!doctype html><html><body>
    <div id="cookie-banner" role="dialog" aria-hidden="true"><p>${cookie}</p></div>
    <header><nav>${nav}</nav></header>
    <main>
      <h1>Uppehållstillstånd för arbete</h1>
      <p>Här beskriver vi vad som gäller om du vill arbeta i Sverige.</p>
      <div role="tablist"><button aria-controls="sa-gar-det-till">${stepHeading}</button></div>
      <div role="tabpanel" id="sa-gar-det-till" aria-hidden="true">
        <h2>${stepHeading}</h2>
        <p>${steps}</p>
      </div>
      <span class="icon" aria-hidden="true">→</span>
    </main>
    <footer><p>${updated}</p></footer>
  </body></html>`;
}

function changed(a: string, b: string): boolean {
  const x = normalizeHtml(a);
  const y = normalizeHtml(b);
  return x.hash !== y.hash && hasMeaningfulChange(x.text, y.text);
}

test('text in an aria-hidden tab panel is part of the hash', () => {
  const { text } = normalizeHtml(page());
  assert.match(text, /fingeravtryck/);
  const other = page({
    steps: 'Du bokar en tid och besöker oss personligen med pass och anställningsavtal. Beslutet kommer med posten.',
  });
  assert.notEqual(normalizeHtml(page()).hash, normalizeHtml(other).hash);
  assert.equal(changed(page(), other), true);
});

test('decorative aria-hidden elements are still stripped', () => {
  const { text } = normalizeHtml(page());
  assert.doesNotMatch(text, /→/);
  assert.doesNotMatch(text, /kakor/);
});

test('a changed cookie banner does not flag', () => {
  assert.equal(changed(page(), page({ cookie: 'Vi och våra partner använder kakor och liknande tekniker.' })), false);
});

test('a changed "last updated" stamp does not flag', () => {
  assert.equal(changed(page(), page({ updated: 'Senast uppdaterad: 2026-12-08' })), false);
});

test('a changed navigation does not flag', () => {
  assert.equal(
    changed(page(), page({ nav: '<a href="/">Start</a><a href="/nyheter">Nyheter</a><a href="/kontakt">Kontakt oss</a>' })),
    false,
  );
});

test('a changed step heading flags', () => {
  assert.equal(changed(page(), page({ stepHeading: 'Så här ansöker du om förlängning av tillståndet' })), true);
});
