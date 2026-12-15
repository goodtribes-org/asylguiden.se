// Office finder (#114). Pure helpers, no imports, so `node --test` can run them.
//
// Directions are plain links built from the office's address and nothing else:
// no map embed, no tiles, no third-party script. Nothing about the reader goes
// into the URL — only the address an editor typed into Strapi. What happens
// after the click is the reader's choice of app.

export interface OfficeAddress {
  address?: string | null;
  postalCode?: string | null;
  city?: string | null;
}

function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * One-line postal address: "Street 1, 123 45 City[, Country]". Null when the
 * office has neither a street address nor a city — a directions link to just
 * a postal code or a country would point somewhere useless.
 */
export function officeAddressLine(office: OfficeAddress, countryName?: string | null): string | null {
  const street = clean(office.address);
  const city = clean(office.city);
  if (!street && !city) return null;
  const place = [clean(office.postalCode), city].filter(Boolean).join(" ");
  return [street, place, clean(countryName)].filter(Boolean).join(", ");
}

/**
 * A directions link for the address. The cross-platform maps URL format: on a
 * phone it opens the installed maps app, elsewhere the website. Only the
 * destination is sent — no origin, no coordinates, no identifiers.
 */
export function directionsUrl(office: OfficeAddress, countryName?: string | null): string | null {
  const line = officeAddressLine(office, countryName);
  if (!line) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(line)}`;
}

/**
 * RFC 5870 `geo:` URI with a query instead of coordinates (the CMS has none),
 * which Android hands to whatever map app the reader has installed.
 */
export function geoUri(office: OfficeAddress, countryName?: string | null): string | null {
  const line = officeAddressLine(office, countryName);
  if (!line) return null;
  return `geo:0,0?q=${encodeURIComponent(line)}`;
}

/** `tel:` href: spaces, dashes and brackets dropped, a leading + kept. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

// Listing and filtering

export interface OfficeAuthority {
  documentId: string;
  name: string;
  slug: string;
  phone?: string | null;
  website?: string | null;
  bookingRequired?: boolean | null;
  interpreterAvailable?: boolean | null;
  /** Locale the authority's text is in; differs from the page when it fell back. */
  locale?: string;
  offices?: Array<OfficeAddress & { id?: number; label?: string | null; openingHours?: string | null; notes?: string | null }> | null;
}

export interface OfficeRow {
  key: string;
  authority: Omit<OfficeAuthority, "offices">;
  label?: string | null;
  address?: string | null;
  postalCode?: string | null;
  city?: string | null;
  openingHours?: string | null;
  notes?: string | null;
}

/** One row per office, sorted by city, then authority name. */
export function officeRows(authorities: OfficeAuthority[], collator = "sv"): OfficeRow[] {
  const rows: OfficeRow[] = [];
  for (const { offices, ...authority } of authorities) {
    (offices ?? []).forEach((office, index) => {
      rows.push({
        key: `${authority.documentId}-${office.id ?? index}`,
        authority,
        label: office.label,
        address: office.address,
        postalCode: office.postalCode,
        city: clean(office.city) || null,
        openingHours: office.openingHours,
        notes: office.notes,
      });
    });
  }
  return rows.sort(
    (a, b) =>
      (a.city ?? "").localeCompare(b.city ?? "", collator) ||
      a.authority.name.localeCompare(b.authority.name, collator)
  );
}

export interface OfficeFilter {
  city?: string | null;
  authority?: string | null;
}

/** Filter by exact city (case-insensitive) and authority slug; empty means any. */
export function filterOffices(rows: OfficeRow[], filter: OfficeFilter): OfficeRow[] {
  const city = clean(filter.city).toLocaleLowerCase();
  const authority = clean(filter.authority);
  return rows.filter(
    (row) =>
      (!city || (row.city ?? "").toLocaleLowerCase() === city) &&
      (!authority || row.authority.slug === authority)
  );
}

/** Distinct cities and authorities for the filter dropdowns, sorted. */
export function officeFilterOptions(rows: OfficeRow[], collator = "sv") {
  const cities = new Set<string>();
  const authorities = new Map<string, string>();
  for (const row of rows) {
    if (row.city) cities.add(row.city);
    authorities.set(row.authority.slug, row.authority.name);
  }
  return {
    cities: [...cities].sort((a, b) => a.localeCompare(b, collator)),
    authorities: [...authorities]
      .map(([slug, name]) => ({ slug, name }))
      .sort((a, b) => a.name.localeCompare(b.name, collator)),
  };
}

/** Query string for the office page filtered to one authority, for guide steps. */
export function officesHref(base: string, authoritySlug: string): string {
  return `${base}/offices?authority=${encodeURIComponent(authoritySlug)}`;
}
