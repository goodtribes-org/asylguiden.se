import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ScrapeError } from '../../utils/errors';
import { isPathAllowed, parseRobots } from '../../utils/robots';
import { MAX_STEPS, scrapeGuidePage } from './scraper';
import { GUIDE_TARGETS } from './targets';
import { stepKeys, toGuidePayload, truncate } from './transform';

const URL_ASYL =
  'https://www.migrationsverket.se/du-vill-ansoka/internationellt-skydd-asyl/att-ansoka-om-internationellt-skydd-asyl.html';
const ASYL = readFileSync(join(__dirname, '__fixtures__', 'att-ansoka-om-asyl.html'), 'utf8');

const page = (panel: string) => `<!DOCTYPE html><html><body>
<h1><span>Du vill ansöka Testsida</span><span aria-hidden="true"><span>Du vill ansöka </span>Testsida</span></h1>
${panel}
</body></html>`;

test('the asylum tab gives six steps, in order, with their headings', () => {
  const guide = scrapeGuidePage(ASYL, URL_ASYL);
  assert.deepEqual(
    guide.steps.map((s) => s.title),
    [
      'Du berättar att du vill ansöka om internationellt skydd',
      'Du lämnar in din ansökan',
      'Du deltar i en eller flera intervjuer',
      'Migrationsverket handlägger',
      'Väntetid medan vi handlägger',
      'Du får beslut',
    ],
  );
  assert.equal(guide.sourceUrl, URL_ASYL);
});

test('the title is read once, without the section word', () => {
  const guide = scrapeGuidePage(ASYL, URL_ASYL);
  assert.equal(guide.title, 'Att ansöka om internationellt skydd (asyl)');
});

test('required documents come only from a "ta med" paragraph followed by a list', () => {
  const guide = scrapeGuidePage(ASYL, URL_ASYL);
  const handIn = guide.steps.find((s) => s.title === 'Du lämnar in din ansökan')!;
  assert.equal(handIn.documents.length, 3);
  assert.equal(handIn.documents[0].label, 'den ifyllda ansökningsblanketten');
  // "Du lämnar in ditt pass …" in step one says "lämna in" but has no list after it.
  const others = guide.steps.filter((s) => s !== handIn);
  assert.ok(others.every((s) => s.documents.length === 0));
});

test('step text keeps h3 sub-headings and splits <br> lines', () => {
  const guide = scrapeGuidePage(ASYL, URL_ASYL);
  const interview = guide.steps[2];
  assert.ok(interview.body.some((p) => p.kind === 'text' && p.text === 'Barn som ansöker om internationellt skydd'));
  const first = guide.steps[0];
  assert.ok(first.body.some((p) => p.kind === 'text' && p.text === 'Du lämnar fingeravtryck'));
  assert.ok(first.body.every((p) => p.kind !== 'text' || p.text === p.text.normalize('NFC')));
});

test('links are absolute, never /flikar/, never anchors', () => {
  const guide = scrapeGuidePage(ASYL, URL_ASYL);
  const links = guide.steps.flatMap((s) => s.links.map((l) => l.url));
  assert.ok(links.length > 0);
  for (const url of links) {
    assert.match(url, /^https:\/\/www\.migrationsverket\.se\//);
    assert.ok(!url.includes('/flikar/'));
    assert.ok(!url.includes('#'));
  }

  const synthetic = scrapeGuidePage(
    page(`<div role="tabpanel" id="sa-gar-det-till" aria-hidden="true">
      <h2>Första steget</h2>
      <p>Läs <a href="/x/flikar/sa-gar-det-till.html">fliken</a>, <a href="#top">upp</a>,
         <a href="mailto:a@b.se">mejl</a> och <a href="/e-tjanster/ansok.html#form">e-tjänsten</a>.</p>
      <h2>Andra steget</h2>
      <p><a href="/blankett.pdf">Blankett</a></p><p>Skicka in den.</p>
    </div>`),
    'https://www.migrationsverket.se/a/b.html',
  );
  assert.deepEqual(synthetic.steps[0].links, [
    { label: 'e-tjänsten', url: 'https://www.migrationsverket.se/e-tjanster/ansok.html' },
  ]);
  // A paragraph that is only a link is not repeated as text.
  assert.deepEqual(synthetic.steps[1].body, [{ kind: 'text', text: 'Skicka in den.' }]);
});

test('a page without the tab is a ScrapeError that names the panels it did find', () => {
  const html = page('<div role="tabpanel" id="ansok"><h2>A</h2><p>x</p><h2>B</h2><p>y</p></div>');
  assert.throws(
    () => scrapeGuidePage(html, 'https://www.migrationsverket.se/a.html'),
    (err: unknown) =>
      err instanceof ScrapeError &&
      JSON.stringify(err.context.tabpanels) === '["ansok"]' &&
      !JSON.stringify(err.context).includes('<h2>'),
  );
});

test('a tab with zero or one step heading is a ScrapeError, never an empty guide', () => {
  for (const inner of ['<p>Bara text.</p>', '<h2>Ett steg</h2><p>Text.</p>']) {
    const html = page(`<div role="tabpanel" id="sa-gar-det-till">${inner}</div>`);
    assert.throws(() => scrapeGuidePage(html, 'https://www.migrationsverket.se/a.html'), ScrapeError);
  }
});

test('a tab with more headings than one process is a ScrapeError', () => {
  const many = Array.from({ length: MAX_STEPS + 1 }, (_, i) => `<h2>Steg nummer ${i}</h2><p>Text.</p>`).join('');
  const html = page(`<div role="tabpanel" id="sa-gar-det-till">${many}</div>`);
  assert.throws(() => scrapeGuidePage(html, 'https://www.migrationsverket.se/a.html'), ScrapeError);
});

test('a step heading with no text under it fails validation without echoing page text', () => {
  const html = page(
    '<div role="tabpanel" id="sa-gar-det-till"><h2>Hemlig rubrik ett</h2><h2>Hemlig rubrik två</h2><p>Text.</p></div>',
  );
  assert.throws(
    () => scrapeGuidePage(html, 'https://www.migrationsverket.se/a.html'),
    (err: unknown) => err instanceof ScrapeError && !JSON.stringify(err.context).includes('Hemlig'),
  );
});

test('robots.txt: the tab URL is refused, the parent page is allowed, and targets are parents', () => {
  const rules = parseRobots('User-agent: *\nDisallow: /*/flikar/\n');
  assert.equal(isPathAllowed(rules, '/x/flikar/sa-gar-det-till.html'), false);
  for (const target of GUIDE_TARGETS) {
    const { pathname } = new URL(target.url);
    assert.equal(isPathAllowed(rules, pathname), true, target.url);
    assert.equal(isPathAllowed(rules, pathname.replace(/\.html$/, '/flikar/sa-gar-det-till.html')), false);
  }
});

test('payload: machine-draft, exact source URL, keys chained, never verified', () => {
  const payload = toGuidePayload(scrapeGuidePage(ASYL, URL_ASYL), {
    countryId: 'country1',
    categoryId: 'cat1',
    authorityId: 'auth1',
  });
  assert.equal(payload.slug, 'migrationsverket-att-ansoka-om-internationellt-skydd-asyl');
  assert.deepEqual(payload.provenance, {
    verificationStatus: 'machine-draft',
    sourceUrl: URL_ASYL,
    sourceAuthority: 'auth1',
  });
  assert.equal(payload.machineTranslated, false);
  assert.ok(payload.summary.length > 0 && payload.summary.length <= 300);
  assert.deepEqual(payload.steps[0].prerequisiteSteps, []);
  for (let i = 1; i < payload.steps.length; i++) {
    assert.deepEqual(payload.steps[i].prerequisiteSteps, [payload.steps[i - 1].key]);
  }
  assert.equal(payload.steps[1].requiredDocuments.length, 3);
  assert.ok(payload.steps.every((s) => s.authority === 'auth1'));

  const serialized = JSON.stringify(payload);
  for (const forbidden of ['lastVerifiedAt', 'verifiedBy', '"verified"', 'publishedAt', 'warningNote', 'cost', 'estimatedTime']) {
    assert.ok(!serialized.includes(forbidden), forbidden);
  }
});

test('step keys are unique within a guide', () => {
  assert.deepEqual(stepKeys(['Du får beslut', 'Du får beslut', '!!!']), ['du-far-beslut', 'du-far-beslut-2', 'steg-3']);
});

test('summary is cut at a word boundary', () => {
  const cut = truncate('ord '.repeat(100).trim());
  assert.ok(cut.length <= 300);
  assert.ok(cut.endsWith('ord…'));
});
