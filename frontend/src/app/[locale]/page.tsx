import { redirect } from "next/navigation";
import { countryPath, DEFAULT_COUNTRY } from "@/lib/countries";

type Props = {
  params: Promise<{ locale: string }>;
};

/**
 * /<locale> has no country. The middleware normally redirects it to the
 * reader's chosen country before it gets here; this is the fallback so the
 * bare locale root can never render an unscoped page.
 */
export default async function LocaleRoot({ params }: Props) {
  const { locale } = await params;
  redirect(countryPath(locale, DEFAULT_COUNTRY));
}
