import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLocaleData, extractUnits, sourceHash, TYPE_SPECS } from './content';
import { ARTICLE, fakeTranslate } from './test-helpers';

const spec = TYPE_SPECS['api::article.article'];

test('extracts strings and block text in order, never URLs, code or empty text', () => {
  const units = extractUnits(ARTICLE, spec);
  const all = units.flatMap((u) => u.parts).join('|');
  assert.equal(units[0].parts[0], 'Så söker du asyl');
  assert.ok(!all.includes('https://'), 'link url sent');
  assert.ok(!all.includes('npm run'), 'code block sent');
  assert.ok(!all.includes('LMA-123'), 'inline code sent');
  assert.ok(all.includes('Migrationsverkets webbplats'), 'link text missing');
  // A paragraph split by bold text and a link stays one unit with several parts.
  const mixed = units.find((u) => u.parts.includes('Migrationsverket'));
  assert.deepEqual(mixed?.parts, ['Kontakta ', 'Migrationsverket', ' via ', 'Migrationsverkets webbplats', '.']);
  units.forEach((u, i) => assert.equal(u.id, i));
});

test('rebuilds the same tree: headings, nested lists, marks, URLs and code unchanged', () => {
  const units = extractUnits(ARTICLE, spec);
  const data = buildLocaleData(ARTICLE, spec, fakeTranslate(units));
  const content = data.content as any[];
  const original = ARTICLE.content as any[];

  // Same shape: replace every text with X and compare.
  const shape = (v: unknown): unknown =>
    JSON.parse(JSON.stringify(v, (k, val) => (k === 'text' ? 'X' : val)));
  assert.deepEqual(shape(content), shape(original));

  assert.equal(content[0].type, 'heading');
  assert.equal(content[0].level, 2);
  assert.equal(content[0].children[0].text, 'EN[Vem kan söka]');
  const link = content[1].children[3];
  assert.equal(link.url, 'https://www.migrationsverket.se/');
  assert.equal(link.children[0].text, 'EN[Migrationsverkets webbplats]');
  assert.equal(content[1].children[1].bold, true);
  // Whitespace around a part is kept from the source.
  assert.equal(content[1].children[0].text, 'EN[Kontakta] ');
  assert.equal(content[1].children[2].text, ' EN[via] ');
  // Code untouched.
  assert.deepEqual(content[4], original[4]);
  assert.equal(content[3].children[0].children[1].text, 'LMA-123');
  // Nested list item translated.
  assert.equal(content[2].children[1].children[0].children[0].text, 'EN[Nästlad punkt]');
});

test('copies verbatim fields and sets the #16 flags, never humanReviewed: true', () => {
  const data = buildLocaleData(ARTICLE, spec, fakeTranslate(extractUnits(ARTICLE, spec)));
  assert.equal(data.sourceUrl, ARTICLE.sourceUrl);
  assert.equal(data.sourceOrganization, 'Migrationsverket');
  assert.equal(data.slug, ARTICLE.slug);
  assert.equal(data.machineTranslated, true);
  assert.equal(data.humanReviewed, false);
  // Only localized fields this worker owns: no relations, no provenance.
  assert.equal('provenance' in data, false);
  assert.equal('category' in data, false);
});

test('does not mutate the source', () => {
  const before = JSON.stringify(ARTICLE);
  buildLocaleData(ARTICLE, spec, fakeTranslate(extractUnits(ARTICLE, spec)));
  assert.equal(JSON.stringify(ARTICLE), before);
});

test('refuses a translation with the wrong number of parts', () => {
  const units = extractUnits(ARTICLE, spec);
  const bad = fakeTranslate(units);
  bad.set(3, ['only one']);
  assert.throws(() => buildLocaleData(ARTICLE, spec, bad));
});

test('concept and authority keep term and name verbatim', () => {
  const concept = {
    term: 'personnummer',
    slug: 'personnummer',
    shortDefinition: 'Ett nummer som identifierar dig.',
    explanation: [{ type: 'paragraph', children: [{ type: 'text', text: 'Du får det av Skatteverket.' }] }],
    whyYouNeedIt: null,
    aliases: ['personnr'],
  };
  const cspec = TYPE_SPECS['api::concept.concept'];
  const units = extractUnits(concept, cspec);
  assert.equal(units.length, 2);
  assert.ok(!units.flatMap((u) => u.parts).includes('personnummer'));
  const data = buildLocaleData(concept, cspec, fakeTranslate(units));
  assert.equal(data.term, 'personnummer');
  assert.deepEqual(data.aliases, ['personnr']);

  const aspec = TYPE_SPECS['api::authority.authority'];
  const authority = { name: 'Skatteverket', slug: 'skatteverket', whatTheyDo: [] };
  assert.equal(extractUnits(authority, aspec).length, 0);
  assert.equal(buildLocaleData(authority, aspec, new Map()).name, 'Skatteverket');
});

test('source hash changes with the content and the locales, not with untouched fields', () => {
  const a = sourceHash(ARTICLE, spec, ['en']);
  assert.equal(a, sourceHash({ ...ARTICLE, updatedAt: 'later' }, spec, ['en']));
  assert.notEqual(a, sourceHash({ ...ARTICLE, title: 'Annan titel' }, spec, ['en']));
  assert.notEqual(a, sourceHash(ARTICLE, spec, ['en', 'ar']));
  assert.equal(sourceHash(ARTICLE, spec, ['ar', 'en']), sourceHash(ARTICLE, spec, ['en', 'ar']));
});
