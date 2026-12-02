import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import Link from "next/link";
import { getConcepts } from "@/lib/strapi";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { countryDisplayName, countryPath } from "@/lib/countries";
import type { Concept } from "@/types";

type Props = {
  params: Promise<{ locale: string; country: string }>;
};

type LetterGroup = { letter: string; concepts: Concept[] };

/**
 * A–Ö in the reader's alphabet. `Intl.Collator` rather than a plain sort: in
 * Swedish å, ä and ö come after z, Arabic and Ukrainian follow their own
 * alphabets, and a code-point sort looks broken to anyone who reads the
 * language. Groups use the same collator at base strength, so a letter that is
 * its own letter in the locale (Swedish Å) gets its own heading, while one
 * that is only an accented variant (Å in English) joins A.
 */
function groupByLetter(concepts: Concept[], locale: string): LetterGroup[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  const sorted = [...concepts].sort((a, b) => collator.compare(a.term, b.term));
  const groups: LetterGroup[] = [];
  for (const concept of sorted) {
    const initial = Array.from(concept.term.trim())[0]?.toLocaleUpperCase(locale) ?? "#";
    const last = groups[groups.length - 1];
    if (last && collator.compare(last.letter, initial) === 0) {
      last.concepts.push(concept);
    } else {
      // Head the group with the bare letter when the locale treats the accent
      // as a variant (English "A" rather than "Ä"), but keep letters that are
      // letters of their own (Swedish "Ä").
      const bare = initial.normalize("NFD").replace(/\p{M}/gu, "");
      const letter = bare && collator.compare(bare, initial) === 0 ? bare : initial;
      groups.push({ letter, concepts: [concept] });
    }
  }
  return groups;
}

export default async function ConceptsPage({ params }: Props) {
  const { locale, country } = await params;
  setRequestLocale(locale);

  let concepts: Concept[];
  try {
    concepts = await getConcepts(locale, country);
  } catch {
    concepts = [];
  }

  return (
    <ConceptsContent
      base={countryPath(locale, country)}
      countryName={countryDisplayName(country, locale)}
      groups={groupByLetter(concepts, locale)}
    />
  );
}

function ConceptsContent({
  base,
  countryName,
  groups,
}: {
  base: string;
  countryName: string;
  groups: LetterGroup[];
}) {
  const t = useTranslations();

  return (
    <main className="max-w-4xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[{ label: t("common.home"), href: base }, { label: t("concept.title") }]}
        className="mb-6"
      />

      <h1 className="text-3xl font-bold mb-2">{t("concept.title")}</h1>
      <p className="text-gray-600 mb-8">{t("concept.intro", { country: countryName })}</p>

      {groups.length > 0 ? (
        <>
          <nav aria-label={t("concept.letters")} className="mb-8">
            <ul className="flex flex-wrap gap-2">
              {groups.map((group, i) => (
                <li key={group.letter}>
                  <a
                    href={`#letter-${i}`}
                    className="flex h-9 min-w-9 items-center justify-center rounded-md border border-gray-200 px-2 font-medium text-primary-700 hover:bg-primary-50"
                  >
                    {group.letter}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          {groups.map((group, i) => (
            <section key={group.letter} id={`letter-${i}`} aria-labelledby={`letter-${i}-heading`} className="mb-8 scroll-mt-24">
              <h2 id={`letter-${i}-heading`} className="mb-3 border-b border-gray-200 pb-1 text-2xl font-bold text-gray-900">
                {group.letter}
              </h2>
              <dl className="space-y-4">
                {group.concepts.map((concept) => (
                  <div key={concept.slug}>
                    <dt>
                      <Link
                        href={`${base}/concepts/${concept.slug}`}
                        className="font-semibold text-primary-700 underline hover:text-primary-800"
                      >
                        <bdi>{concept.term}</bdi>
                      </Link>
                    </dt>
                    <dd className="text-gray-600">{concept.shortDefinition}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </>
      ) : (
        <div className="text-center py-12 text-gray-500">
          <p>{t("concept.noConcepts")}</p>
        </div>
      )}
    </main>
  );
}
