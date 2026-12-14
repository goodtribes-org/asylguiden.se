/**
 * A fake Strapi + Meilisearch for the tool tests, shaped like the seed data
 * (backend/src/index.ts: skaffa-personnummer, BankID, Skatteverket) and like
 * Strapi 5's REST responses. Every request is recorded so tests can assert
 * what was asked (locale, status=published).
 */

type Entity = Record<string, any>;

const GUIDE_PROVENANCE = {
  verificationStatus: 'needs-review',
  sourceUrl: 'https://www.skatteverket.se/folkbokforing',
  lastVerifiedAt: null,
  sourceAuthority: { name: 'Skatteverket' },
};

const skatteverket = {
  name: 'Skatteverket',
  slug: 'skatteverket',
  type: 'government',
  website: 'https://www.skatteverket.se',
  phone: null, // deliberately empty in the seed (#9)
  interpreterAvailable: true,
  languagesSupported: ['sv', 'en'],
  bookingRequired: true,
  offices: [{ label: 'Servicekontor Stockholm', city: 'Stockholm', address: '', openingHours: 'Mån–fre 9–16' }],
};
const migrationsverket = {
  name: 'Migrationsverket',
  slug: 'migrationsverket',
  type: 'government',
  website: 'https://www.migrationsverket.se',
  phone: '',
  interpreterAvailable: null,
  languagesSupported: null,
  bookingRequired: null,
  offices: [],
};

const guide: Entity = {
  documentId: 'guide1',
  locale: 'sv',
  slug: 'skaffa-personnummer',
  title: 'Skaffa personnummer',
  summary: 'Vad du behöver göra för att bli folkbokförd i Sverige och få ett personnummer.',
  estimatedTotalTime: '4–12 veckor',
  country: { code: 'se', name: 'Sverige' },
  category: null,
  prerequisites: [],
  provenance: GUIDE_PROVENANCE,
  steps: [
    {
      key: 'kontrollera-krav',
      title: 'Kontrollera att du uppfyller kraven',
      authority: skatteverket,
      estimatedTime: '1 dag',
      cost: 'Gratis',
      warningNote: 'Kraven ändras ibland. Kontrollera alltid aktuell information hos Skatteverket innan du bokar besök.',
      requiredDocuments: [],
      prerequisiteSteps: null,
    },
    {
      key: 'samla-dokument',
      title: 'Samla ihop dina dokument',
      authority: migrationsverket,
      estimatedTime: '1–2 veckor',
      cost: 'Gratis',
      prerequisiteSteps: ['kontrollera-krav'],
      requiredDocuments: [
        { label: 'Pass eller annan identitetshandling', whereToGetIt: 'Ditt hemlands myndighet eller ambassad' },
        { label: 'Uppehållstillståndskort', whereToGetIt: 'Migrationsverket' },
      ],
    },
    {
      key: 'boka-besok',
      title: 'Boka och gå på besök hos Skatteverket',
      authority: skatteverket,
      prerequisiteSteps: ['samla-dokument'],
      requiredDocuments: [],
    },
    {
      key: 'vanta-beslut',
      title: 'Vänta på beslut',
      authority: skatteverket,
      prerequisiteSteps: ['boka-besok'],
      requiredDocuments: [],
    },
  ],
};

export const LONG_TEXT = 'Ord '.repeat(400);

// Steps are localized (beslutslogg 28): the English version has its own steps
// with the same keys; the Ukrainian one has none yet.
const guideEn: Entity = {
  ...guide,
  locale: 'en',
  title: 'Get a personal identity number',
  steps: guide.steps.map((step: Entity) => ({ ...step, title: `EN: ${step.title}` })),
};
const guideUk: Entity = { ...guide, locale: 'uk', title: 'Отримати персональний номер', steps: [] };

const DATA: Record<string, Entity[]> = {
  guides: [guide, guideEn, guideUk],
  authorities: [
    { documentId: 'auth1', locale: 'sv', country: { code: 'se' }, provenance: { verificationStatus: 'needs-review', sourceUrl: 'https://www.skatteverket.se' }, ...skatteverket },
    { documentId: 'auth2', locale: 'sv', country: { code: 'se' }, provenance: { verificationStatus: 'needs-review', sourceUrl: 'https://www.migrationsverket.se' }, ...migrationsverket },
  ],
  concepts: [
    {
      documentId: 'c1',
      locale: 'sv',
      slug: 'bankid',
      term: 'BankID',
      shortDefinition: 'En digital legitimation som du använder för att logga in hos myndigheter, banker och vården.',
      aliases: ['bank id', 'bank-id', 'bankid', 'mobilt bankid'],
      country: { code: 'se', name: 'Sverige' },
      relatedConcepts: [{ term: 'Personnummer', slug: 'personnummer', shortDefinition: 'Ditt nummer.' }],
      provenance: { verificationStatus: 'needs-review' },
    },
    {
      documentId: 'c2',
      locale: 'sv',
      slug: 'samordningsnummer',
      term: 'Samordningsnummer',
      shortDefinition: 'Ett identitetsnummer för dig som inte är folkbokförd.',
      aliases: ['samordnings nummer'],
      country: null,
      provenance: null,
    },
  ],
  countries: [
    { locale: 'sv', code: 'se', name: 'Sverige', isActive: true, defaultLocale: 'sv', contentLocales: ['sv', 'en'] },
    { locale: 'en', code: 'se', name: 'Sweden', isActive: true, defaultLocale: 'sv', contentLocales: ['sv', 'en'] },
  ],
  'community-tips': [
    {
      documentId: 'tip1',
      locale: 'sv',
      body: 'Boka tid tidigt, det var två veckors kö när jag var där.',
      relatedStepKey: 'samla-dokument',
      relatedGuideDocumentId: 'guide1',
      // A tip must never surface a source, even if one were stored.
      provenance: { verificationStatus: 'community', sourceUrl: 'https://example.org/should-not-show' },
    },
  ],
  articles: [{ documentId: 'a1', locale: 'sv', provenance: { verificationStatus: 'verified', sourceUrl: 'https://www.migrationsverket.se/a', lastVerifiedAt: '2026-10-01T00:00:00.000Z' } }],
  faqs: [{ documentId: 'f1', locale: 'sv' }],
  categories: [{ locale: 'sv', slug: 'boende', children: [{ slug: 'hyra' }] }],
};

export const INDEX_HITS: Entity[] = [
  { documentId: 'guide1', contentType: 'guide', title: 'Skaffa personnummer', summary: LONG_TEXT, slug: 'skaffa-personnummer', locale: 'sv', country: 'se', category: null, verificationStatus: 'needs-review' },
  { documentId: 'guide1', parentDocumentId: 'guide1', contentType: 'step', title: 'Samla ihop dina dokument', summary: 'Pass', slug: 'skaffa-personnummer', locale: 'sv', country: 'se', stepKey: 'samla-dokument', stepNumber: 2, guideTitle: 'Skaffa personnummer', verificationStatus: 'needs-review' },
  // Unpublished since it was indexed: Strapi no longer returns it.
  { documentId: 'gone', contentType: 'article', title: 'Utkast', summary: 'ogranskad', slug: 'utkast', locale: 'sv', country: 'se', verificationStatus: 'machine-draft' },
  { documentId: 'tip1', contentType: 'community-tip', title: 'Boka tid tidigt', summary: 'Boka tid tidigt, det var två veckors kö.', slug: 'skaffa-personnummer', locale: 'sv', country: 'se', stepKey: 'samla-dokument', guideTitle: 'Skaffa personnummer', verificationStatus: 'community' },
  { documentId: 'a1', contentType: 'article', title: 'Uppehållstillstånd', summary: 'Om tillstånd', slug: 'uppehallstillstand', locale: 'sv', country: null, verificationStatus: 'verified' },
  { documentId: 'f1', contentType: 'faq', title: 'Vad är LMA?', summary: 'Svar', slug: null, locale: 'sv', country: null, verificationStatus: null },
  { documentId: 'c1', contentType: 'concept', title: 'BankID', summary: 'Legitimation', slug: 'bankid', locale: 'sv', country: 'se', verificationStatus: 'needs-review' },
  { documentId: 'c2', contentType: 'concept', title: 'Samordningsnummer', summary: 'Nummer', slug: 'samordningsnummer', locale: 'sv', country: null, verificationStatus: null },
  { documentId: 'auth1', contentType: 'authority', title: 'Skatteverket', summary: '', slug: 'skatteverket', locale: 'sv', country: 'se', verificationStatus: 'needs-review' },
  { documentId: 'auth2', contentType: 'authority', title: 'Migrationsverket', summary: '', slug: 'migrationsverket', locale: 'sv', country: 'se', verificationStatus: 'needs-review' },
  { documentId: 'guide1', contentType: 'guide', title: 'dup', summary: '', slug: 'x', locale: 'sv', country: 'se', verificationStatus: null },
];

export interface Recorded {
  kind: 'strapi' | 'meili';
  collection?: string;
  params: URLSearchParams;
  body?: any;
}

/** Find the value of the first param whose key ends with `suffix`. */
function paramEnding(params: URLSearchParams, suffix: string): string | null {
  for (const [k, v] of params) if (k.endsWith(suffix)) return v;
  return null;
}

function paramsMatching(params: URLSearchParams, re: RegExp): string[] {
  return [...params].filter(([k]) => re.test(k)).map(([, v]) => v);
}

export function fakeBackends(options: { failStrapi?: boolean } = {}) {
  const requests: Recorded[] = [];

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith('/indexes/')) {
      const body = JSON.parse(String(init?.body));
      requests.push({ kind: 'meili', params: url.searchParams, body });
      // A query starting with "zzz" matches nothing, like a question whose first
      // word is in no document (#88).
      if (String(body.q).startsWith('zzz')) return Response.json({ hits: [], estimatedTotalHits: 0 });
      const hits = INDEX_HITS.slice(0, body.limit);
      return Response.json({ hits, estimatedTotalHits: INDEX_HITS.length });
    }

    const collection = url.pathname.replace(/^\/api\//, '');
    const p = url.searchParams;
    requests.push({ kind: 'strapi', collection, params: p });
    if (options.failStrapi) return new Response('boom', { status: 500 });

    const locale = p.get('locale');
    // Strapi 5: a localized type asked without a locale answers with nothing (#6).
    if (!locale) return Response.json({ data: [], meta: {} });

    let rows = (DATA[collection] ?? []).filter((e) => e.locale === locale);
    const ids = paramsMatching(p, /^filters\[documentId\]\[\$in\]\[\d+\]$/);
    if (ids.length) rows = rows.filter((e) => ids.includes(e.documentId));
    const id = p.get('filters[documentId][$eq]');
    if (id) rows = rows.filter((e) => e.documentId === id);
    const slug = paramEnding(p, '[slug][$eq]');
    const name = paramEnding(p, '[name][$containsi]');
    if (name !== null) {
      rows = rows.filter((e) => e.slug === slug || String(e.name).toLowerCase().includes(name.toLowerCase()));
    } else if (slug !== null) {
      rows = rows.filter((e) => e.slug === slug);
    }
    const guideId = p.get('filters[relatedGuide][documentId][$eq]');
    if (guideId) rows = rows.filter((e) => e.relatedGuideDocumentId === guideId);
    const stepKey = p.get('filters[relatedStepKey][$eq]');
    if (stepKey) rows = rows.filter((e) => e.relatedStepKey === stepKey);

    return Response.json({ data: rows, meta: { pagination: { page: 1, pageCount: 1, total: rows.length } } });
  }) as typeof fetch;

  return { fetchImpl, requests };
}
