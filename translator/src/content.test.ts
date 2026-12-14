import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildLocaleData,
  emptyRelations,
  extractUnits,
  linkTargets,
  relationIds,
  relationPopulate,
  sharedData,
  sharedPopulate,
  sourceHash,
  sourcePopulate,
  TYPE_SPECS,
  type Links,
} from './content';
import { ARTICLE, fakeTranslate, GUIDE, NO_LINKS } from './test-helpers';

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
  const { data } = buildLocaleData(ARTICLE, spec, fakeTranslate(units), NO_LINKS);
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
  const { data } = buildLocaleData(ARTICLE, spec, fakeTranslate(extractUnits(ARTICLE, spec)), NO_LINKS);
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
  buildLocaleData(ARTICLE, spec, fakeTranslate(extractUnits(ARTICLE, spec)), NO_LINKS);
  assert.equal(JSON.stringify(ARTICLE), before);
});

test('refuses a translation with the wrong number of parts', () => {
  const units = extractUnits(ARTICLE, spec);
  const bad = fakeTranslate(units);
  bad.set(3, ['only one']);
  assert.throws(() => buildLocaleData(ARTICLE, spec, bad, NO_LINKS));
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
  const { data } = buildLocaleData(concept, cspec, fakeTranslate(units), NO_LINKS);
  assert.equal(data.term, 'personnummer');
  assert.deepEqual(data.aliases, ['personnr']);

  const aspec = TYPE_SPECS['api::authority.authority'];
  const authority = { name: 'Skatteverket', slug: 'skatteverket', whatTheyDo: [] };
  assert.equal(extractUnits(authority, aspec).length, 0);
  assert.equal(buildLocaleData(authority, aspec, new Map(), NO_LINKS).data.name, 'Skatteverket');
});

test('source hash changes with the content and the locales, not with untouched fields', () => {
  const a = sourceHash(ARTICLE, spec, ['en']);
  assert.equal(a, sourceHash({ ...ARTICLE, updatedAt: 'later' }, spec, ['en']));
  assert.notEqual(a, sourceHash({ ...ARTICLE, title: 'Annan titel' }, spec, ['en']));
  assert.notEqual(a, sourceHash(ARTICLE, spec, ['en', 'ar']));
  assert.equal(sourceHash(ARTICLE, spec, ['ar', 'en']), sourceHash(ARTICLE, spec, ['en', 'ar']));
});

const gspec = TYPE_SPECS['api::guide.guide'];

test('guide steps: only their text is sent, never keys, URLs or ids', () => {
  const units = extractUnits(GUIDE, gspec);
  const parts = units.flatMap((u) => u.parts);
  // 3 guide fields; step 1: title, description, warningNote, estimatedTime and 2 + 2 document
  // fields (null ones skipped); step 2: title, description (one unit, three parts),
  // estimatedTime, cost; step 3: title.
  assert.equal(units.length, 3 + (4 + 4) + 4 + 1);
  assert.deepEqual(units.find((u) => u.parts.includes('närmaste kontor'))?.parts, ['Hitta ', 'närmaste kontor', '.']);
  for (const text of ['boka-besok', 'https://', 'authSKV', 'countrySE']) {
    assert.ok(!parts.some((p) => p.includes(text)), `${text} sent`);
  }
  assert.ok(parts.includes('Uppehållstillståndskort'));
});

test('guide steps: rebuilt from sv with the same keys and structure, text translated', () => {
  const units = extractUnits(GUIDE, gspec);
  const links: Links = { locale: 'en', fill: new Set(), exists: (path, id) => path === 'authorities' && id === 'authSKV' };
  const { data, omitted } = buildLocaleData(GUIDE, gspec, fakeTranslate(units), links);
  const steps = data.steps as any[];
  assert.deepEqual(steps.map((s) => s.key), ['boka-besok', 'ga-till-kontoret', 'vanta-pa-beslut']);
  assert.deepEqual(steps.map((s) => s.prerequisiteSteps), [[], ['boka-besok'], ['ga-till-kontoret']]);
  assert.equal(steps[0].actionUrl, 'https://www.skatteverket.se/boka');
  assert.equal(steps[0].title, 'EN[Boka ett besök]');
  assert.equal(steps[0].warningNote, 'EN[Gå inte utan bokning.]');
  assert.equal(steps[0].description[0].children[0].text, 'EN[Boka tid hos Skatteverket.]');
  assert.equal(steps[1].description[0].children[1].url, 'https://www.skatteverket.se/kontor');
  assert.equal(steps[1].description[0].children[1].children[0].text, 'EN[närmaste kontor]');
  assert.equal(steps[1].cost, 'EN[Gratis]');
  assert.equal(steps[2].description, null);
  // The document list follows sv; its text is translated, empty fields stay empty.
  assert.deepEqual(steps[0].requiredDocuments, [
    { label: 'EN[Pass]', description: 'EN[Giltigt pass.]', whereToGetIt: null },
    { label: 'EN[Uppehållstillståndskort]', description: null, whereToGetIt: 'EN[Migrationsverket]' },
  ]);
  // No component or relation ids from sv: a PUT with these replaces the old steps.
  assert.ok(!JSON.stringify(steps).includes('"id"'));
  // Authority mapped to the en version of the same document, or left out.
  assert.deepEqual(steps[0].authority, { connect: [{ documentId: 'authSKV', locale: 'en' }] });
  assert.equal('authority' in steps[1], false);
  assert.equal('authority' in steps[2], false);
  assert.deepEqual(omitted, [{ field: 'steps[1].authority', documentId: 'authMissing' }]);
  // Relations not asked for are not touched.
  assert.equal('country' in data, false);
});

test('relations: filled only where the target is empty, mapped by documentId to the target locale', () => {
  assert.deepEqual([...emptyRelations(null, gspec)].sort(), ['category', 'country', 'prerequisites']);
  const target = { country: { documentId: 'countrySE' }, category: null, prerequisites: [] };
  assert.deepEqual([...emptyRelations(target, gspec)].sort(), ['category', 'prerequisites']);

  const fill = emptyRelations(null, gspec);
  assert.deepEqual(
    Object.fromEntries(linkTargets(GUIDE, gspec, fill)),
    { countries: ['countrySE'], categories: ['catID'], guides: ['guidePre'], authorities: ['authSKV', 'authMissing'] },
  );
  const has = new Set(['countries:countrySE', 'categories:catID', 'authorities:authSKV']);
  const links: Links = { locale: 'en', fill, exists: (path, id) => has.has(`${path}:${id}`) };
  const { data, omitted } = buildLocaleData(GUIDE, gspec, fakeTranslate(extractUnits(GUIDE, gspec)), links);
  assert.deepEqual(data.country, { connect: [{ documentId: 'countrySE', locale: 'en' }] });
  assert.deepEqual(data.category, { connect: [{ documentId: 'catID', locale: 'en' }] });
  assert.equal('prerequisites' in data, false);
  assert.deepEqual(omitted.map((o) => o.field).sort(), ['prerequisites', 'steps[1].authority']);
  assert.equal(relationIds([{ documentId: 'a' }, { documentId: 'b' }]).join(), 'a,b');
});

test('guide source hash follows the steps', () => {
  const a = sourceHash(GUIDE, gspec, ['en']);
  const changed = structuredClone(GUIDE);
  changed.steps[2].title = 'Vänta';
  assert.notEqual(a, sourceHash(changed, gspec, ['en']));
  const reordered = structuredClone(GUIDE);
  reordered.steps[0].authority = { id: 99, documentId: 'authSKV', name: 'other populate' };
  assert.equal(a, sourceHash(reordered, gspec, ['en']));
});

test('populate: relation documentIds, step authority and documents for the source', () => {
  const p = sourcePopulate(gspec);
  assert.equal(p['populate[country][fields][0]'], 'documentId');
  assert.equal(p['populate[steps][populate][authority][fields][0]'], 'documentId');
  assert.equal(p['populate[steps][populate][requiredDocuments]'], 'true');
  assert.equal(relationPopulate(gspec)['populate[steps][populate][requiredDocuments]'], undefined);
  assert.deepEqual(Object.keys(relationPopulate(TYPE_SPECS['api::authority.authority'])), ['populate[country][fields][0]']);
});

test('shared fields for a new locale: ids stripped, media as ids, provenance authority mapped or waited for', () => {
  const aspec = TYPE_SPECS['api::authority.authority'];
  const draft = {
    name: 'Skatteverket',
    phone: '0771',
    type: 'agency',
    offices: [{ id: 3, label: 'Kontor', city: 'Malmö' }],
    provenance: { id: 9, verificationStatus: 'verified', sourceAuthority: { id: 1, documentId: 'authSKV' } },
  };
  const yes = { locale: 'en', exists: () => true };
  const result = sharedData(draft, aspec, yes);
  assert.ok('data' in result);
  assert.deepEqual(result.data, {
    phone: '0771',
    type: 'agency',
    offices: [{ label: 'Kontor', city: 'Malmö' }],
    provenance: { verificationStatus: 'verified', sourceAuthority: { connect: [{ documentId: 'authSKV', locale: 'en' }] } },
  });
  assert.equal('name' in result.data, false);
  assert.deepEqual(sharedData(draft, aspec, { locale: 'en', exists: () => false }), {
    missing: { field: 'provenance.sourceAuthority', documentId: 'authSKV' },
  });

  const article = { featuredImage: { id: 12, url: '/x.png' }, seo: { id: 4, metaTitle: 'T', ogImage: null }, isFeatured: true, provenance: null };
  const a = sharedData(article, spec, yes);
  assert.ok('data' in a);
  assert.deepEqual(a.data, { featuredImage: 12, seo: { metaTitle: 'T', ogImage: null }, isFeatured: true, provenance: null });
  assert.equal(sharedPopulate(spec)['populate[seo][populate][ogImage][fields][0]'], 'id');
  assert.equal(sharedPopulate(aspec)['populate[offices]'], 'true');
});
