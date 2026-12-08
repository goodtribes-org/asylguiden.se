import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { Route } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getGuideStepKeys, type GuideStepKeys } from "@/lib/strapi";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { DeleteMyDataButton } from "@/components/profile/DeleteMyDataButton";

type Props = {
  params: Promise<{ locale: string }>;
};

type Path = { guide: GuideStepKeys; done: number; total: number };

/**
 * "Mina vägar" (#33): the guides the user has started, with how many of each
 * guide's current steps are done. /profile is protected in middleware.ts; the
 * session is checked here as well, since the data is the user's own.
 */
export default async function PathsPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/${locale}/login`);
  }

  const rows = await prisma.stepProgress.findMany({
    where: { userId: session.user.id },
    select: { guideDocumentId: true, stepKey: true },
  });

  const doneByGuide = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!doneByGuide.has(r.guideDocumentId)) doneByGuide.set(r.guideDocumentId, new Set());
    doneByGuide.get(r.guideDocumentId)!.add(r.stepKey);
  }

  let guides = new Map<string, GuideStepKeys>();
  let unavailable = false;
  if (doneByGuide.size > 0) {
    try {
      guides = await getGuideStepKeys(locale, [...doneByGuide.keys()]);
    } catch {
      unavailable = true;
    }
  }

  // Count only keys that are still steps of the guide: a removed step does not
  // count as done, and an inserted one simply adds to the total (#7, #33).
  const paths: Path[] = [];
  for (const [documentId, keys] of doneByGuide) {
    const guide = guides.get(documentId);
    if (!guide || guide.stepKeys.length === 0) continue;
    const done = guide.stepKeys.filter((k) => keys.has(k)).length;
    if (done > 0) paths.push({ guide, done, total: guide.stepKeys.length });
  }
  paths.sort((a, b) => a.done / a.total - b.done / b.total || a.guide.title.localeCompare(b.guide.title));

  return <PathsContent locale={locale} paths={paths} unavailable={unavailable} />;
}

function PathsContent({ locale, paths, unavailable }: { locale: string; paths: Path[]; unavailable: boolean }) {
  const t = useTranslations();

  return (
    <main className="max-w-2xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[
          { label: t("common.home"), href: `/${locale}` },
          { label: t("profile.title"), href: `/${locale}/profile` },
          { label: t("progress.pathsTitle") },
        ]}
        className="mb-6"
      />

      <h1 className="text-3xl font-bold mb-2">{t("progress.pathsTitle")}</h1>
      <p className="text-gray-600 mb-8">{t("progress.pathsIntro")}</p>

      {unavailable ? (
        <p className="text-gray-700" role="alert">
          {t("common.error")}
        </p>
      ) : paths.length === 0 ? (
        <div className="text-center py-12">
          <Route aria-hidden="true" className="h-12 w-12 text-gray-300 mx-auto mb-4" />
          <p className="text-lg text-gray-600 mb-4">{t("progress.pathsEmpty")}</p>
          <Link href={`/${locale}/guides`} className="text-primary-700 underline hover:text-primary-800">
            {t("common.guides")}
          </Link>
        </div>
      ) : (
        <ul className="space-y-4">
          {paths.map(({ guide, done, total }) => (
            <li key={guide.documentId} className="rounded-lg border border-gray-200 bg-white p-4">
              <Link
                href={`/${locale}/guides/${guide.slug}`}
                className="text-lg font-semibold text-primary-700 hover:underline"
              >
                {guide.title}
              </Link>
              <p className="mt-1 text-sm text-gray-700">
                {t("progress.summary", { done, total })}
                {done < total && <> · {t("progress.remaining", { count: total - done })}</>}
              </p>
              <div
                className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={done}
                aria-label={guide.title}
              >
                <div className="h-full rounded-full bg-primary-600" style={{ width: `${Math.round((done / total) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <section className="mt-12 border-t border-gray-200 pt-6" aria-labelledby="my-data">
        <h2 id="my-data" className="text-lg font-semibold text-gray-900">
          {t("progress.myDataTitle")}
        </h2>
        <p className="mt-1 text-sm text-gray-600">{t("progress.myDataIntro")}</p>
        <p className="mt-1 mb-4 text-sm text-gray-600">{t("progress.myDataReports")}</p>
        <DeleteMyDataButton />
      </section>
    </main>
  );
}
