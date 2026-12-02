import createMiddleware from "next-intl/middleware";
import { NextRequest, NextResponse } from "next/server";
import { routing } from "./src/i18n/routing";
import {
  ACCOUNT_ROUTES,
  COUNTRY_COOKIE,
  COUNTRY_SCOPED_ROUTES,
  DEFAULT_COUNTRY,
  isCountryCode,
} from "./src/lib/countries";

const intlMiddleware = createMiddleware(routing);

const protectedRoutes: readonly string[] = ["bookmarks", "profile"];

function isLocale(value: string | undefined): value is string {
  return (routing.locales as readonly string[]).includes(value ?? "");
}

/**
 * Split a pathname into locale, optional country and the route after them.
 *
 * Matching is per path segment, never by string prefix: with a country segment
 * in the URL, `/sv/se/profile` does not start with `/sv/profile`, and a prefix
 * check would let a protected route through silently (#31 criterion 4).
 */
function parsePath(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  const locale = isLocale(segments[0]) ? segments[0] : null;
  const afterLocale = locale ? segments.slice(1) : segments;
  const country = isCountryCode(afterLocale[0]) ? afterLocale[0] : null;
  const route = country ? afterLocale.slice(1) : afterLocale;
  return { locale, country, route };
}

/** The reader's chosen country, used only to pick a redirect target. */
function preferredCountry(request: NextRequest): string {
  const value = request.cookies.get(COUNTRY_COOKIE)?.value;
  return isCountryCode(value) ? value : DEFAULT_COUNTRY;
}

function redirectTo(request: NextRequest, pathname: string) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  return NextResponse.redirect(url);
}

export default function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const { locale, country, route } = parsePath(pathname);
  const first = route[0];

  // 1. Protected routes, with or without a country segment.
  if (first && protectedRoutes.includes(first)) {
    const token =
      request.cookies.get("authjs.session-token")?.value ||
      request.cookies.get("__Secure-authjs.session-token")?.value;

    if (!token) {
      const loginUrl = new URL(`/${locale ?? routing.defaultLocale}/login`, request.url);
      loginUrl.searchParams.set("callbackUrl", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  // Everything below needs a locale; without one, next-intl adds it first and
  // the next request comes back through here.
  if (locale) {
    // 2. Account routes are not country-scoped: /sv/se/profile → /sv/profile.
    if (country && first && (ACCOUNT_ROUTES as readonly string[]).includes(first)) {
      return redirectTo(request, `/${locale}/${route.join("/")}`);
    }

    // 3. No country yet: the bare locale root, or a pre-#31 content URL such
    //    as /sv/articles/<slug>. Send it to the reader's country rather than
    //    letting links that were already shared 404.
    if (!country && (!first || (COUNTRY_SCOPED_ROUTES as readonly string[]).includes(first))) {
      const rest = route.length ? `/${route.join("/")}` : "";
      return redirectTo(request, `/${locale}/${preferredCountry(request)}${rest}`);
    }
  }

  return intlMiddleware(request);
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
