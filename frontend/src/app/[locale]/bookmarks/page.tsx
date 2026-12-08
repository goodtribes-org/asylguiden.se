import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { setRequestLocale } from "next-intl/server";
import { useTranslations } from "next-intl";
import { prisma } from "@/lib/prisma";
import { getSavedContent, type SavedContent, type SavedContentType } from "@/lib/strapi";
import { resolveLegacySavedItems, SAVED_ITEM_TYPES } from "@/lib/saved-items";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { BookmarkX } from "lucide-react";

type Props = {
  params: Promise<{ locale: string }>;
};

type Entry = SavedContent & { itemType: SavedContentType };

// URL segment per saved type. Country-less on purpose: middleware sends
// /<locale>/<segment>/<slug> to the reader's country, and the page then to the
// item's own country.
const SEGMENT: Record<SavedContentType, string> = {
  article: "articles",
  guide: "guides",
  concept: "concepts",
};

export default async function BookmarksPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  const session = await auth();

  if (!session?.user?.id) {
    redirect(`/${locale}/login`);
  }

  // Pre-#33 bookmarks were copied with only a numeric id; translate them now.
  await resolveLegacySavedItems(session.user.id);

  const items = await prisma.savedItem.findMany({
    where: { userId: session.user.id, documentId: { not: null } },
    select: { itemType: true, documentId: true },
    orderBy: { createdAt: "desc" },
  });

  const entries: Entry[] = [];
  let unavailable = false;
  for (const itemType of SAVED_ITEM_TYPES) {
    const ids = items.filter((i) => i.itemType === itemType).map((i) => i.documentId as string);
    if (ids.length === 0) continue;
    try {
      const content = await getSavedContent(locale, itemType, ids);
      for (const id of ids) {
        const c = content.get(id);
        if (c) entries.push({ ...c, itemType });
      }
    } catch {
      unavailable = true;
    }
  }

  return <BookmarksContent locale={locale} entries={entries} unavailable={unavailable} />;
}

function BookmarksContent({
  locale,
  entries,
  unavailable,
}: {
  locale: string;
  entries: Entry[];
  unavailable: boolean;
}) {
  const t = useTranslations();

  return (
    <main className="max-w-4xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[
          { label: t("common.home"), href: `/${locale}` },
          { label: t("bookmarks.title") },
        ]}
        className="mb-6"
      />

      <h1 className="text-3xl font-bold mb-8">{t("bookmarks.title")}</h1>

      {unavailable && (
        <p className="mb-4 text-gray-700" role="alert">
          {t("common.error")}
        </p>
      )}

      {entries.length === 0 ? (
        !unavailable && (
          <div className="text-center py-16">
            <BookmarkX aria-hidden="true" className="h-16 w-16 text-gray-300 mx-auto mb-4" />
            <p className="text-lg text-gray-500 mb-2">{t("bookmarks.empty")}</p>
            <p className="text-sm text-gray-600">{t("bookmarks.emptyDescription")}</p>
          </div>
        )
      ) : (
        <ul className="space-y-3">
          {entries.map((e) => (
            <li key={`${e.itemType}-${e.documentId}`} className="rounded-lg border border-gray-200 bg-white p-4">
              <span className="block text-xs font-medium uppercase text-gray-500">
                {t(`common.${SEGMENT[e.itemType]}`)}
              </span>
              <Link
                href={`/${locale}/${SEGMENT[e.itemType]}/${e.slug}`}
                className="text-lg font-semibold text-primary-700 hover:underline"
              >
                {e.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
