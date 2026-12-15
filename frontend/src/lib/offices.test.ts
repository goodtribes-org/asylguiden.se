/**
 * Tests for the office finder helpers (#114). Run with
 * `npm run test --workspace=frontend`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  directionsUrl,
  filterOffices,
  geoUri,
  officeAddressLine,
  officeFilterOptions,
  officeRows,
  officesHref,
  telHref,
} from "./offices.ts";

const office = { address: "Kungsgatan 1", postalCode: "111 43", city: "Stockholm" };

test("address line joins street, postal code + city, country", () => {
  assert.equal(officeAddressLine(office, "Sverige"), "Kungsgatan 1, 111 43 Stockholm, Sverige");
  assert.equal(officeAddressLine(office), "Kungsgatan 1, 111 43 Stockholm");
  assert.equal(officeAddressLine({ city: "  Malmö " }), "Malmö");
  assert.equal(officeAddressLine({ address: " Storgatan   5 " }), "Storgatan 5");
});

test("no street and no city means no address — and no directions link", () => {
  assert.equal(officeAddressLine({ postalCode: "111 43" }, "Sverige"), null);
  assert.equal(directionsUrl({ postalCode: "111 43" }, "Sverige"), null);
  assert.equal(geoUri({}), null);
});

test("directions URL carries only the encoded destination", () => {
  const url = directionsUrl(office, "Sverige");
  assert.equal(
    url,
    "https://www.google.com/maps/dir/?api=1&destination=Kungsgatan%201%2C%20111%2043%20Stockholm%2C%20Sverige"
  );
  const parsed = new URL(url!);
  assert.deepEqual([...parsed.searchParams.keys()], ["api", "destination"]);
  assert.equal(parsed.searchParams.get("destination"), "Kungsgatan 1, 111 43 Stockholm, Sverige");
});

test("directions URL encodes characters that would break the query", () => {
  const url = directionsUrl({ address: "Box 7 & 8 #2", city: "Göteborg" })!;
  assert.equal(new URL(url).searchParams.get("destination"), "Box 7 & 8 #2, Göteborg");
  assert.ok(!url.includes("#"));
});

test("geo: URI uses a query, not coordinates", () => {
  assert.equal(geoUri(office), "geo:0,0?q=Kungsgatan%201%2C%20111%2043%20Stockholm");
});

test("tel: href keeps digits and a leading +", () => {
  assert.equal(telHref("+46 (0)771-235 235"), "tel:+460771235235");
  assert.equal(telHref("0771 - 235 235"), "tel:0771235235");
});

const authorities = [
  {
    documentId: "b",
    name: "Skatteverket",
    slug: "skatteverket",
    offices: [
      { id: 1, city: "Stockholm", address: "A 1" },
      { id: 2, city: "Malmö", address: "B 2" },
    ],
  },
  { documentId: "a", name: "Migrationsverket", slug: "migrationsverket", offices: [{ id: 3, city: "Stockholm" }] },
  { documentId: "c", name: "Kronofogden", slug: "kronofogden", offices: null },
];

test("rows are one per office, sorted by city then authority", () => {
  const rows = officeRows(authorities);
  assert.deepEqual(
    rows.map((r) => [r.city, r.authority.slug]),
    [
      ["Malmö", "skatteverket"],
      ["Stockholm", "migrationsverket"],
      ["Stockholm", "skatteverket"],
    ]
  );
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length);
});

test("filter by city (case-insensitive) and by authority slug", () => {
  const rows = officeRows(authorities);
  assert.equal(filterOffices(rows, { city: "stockholm" }).length, 2);
  assert.equal(filterOffices(rows, { authority: "skatteverket" }).length, 2);
  assert.equal(filterOffices(rows, { city: "Stockholm", authority: "skatteverket" }).length, 1);
  assert.equal(filterOffices(rows, { city: "", authority: null }).length, 3);
  assert.equal(filterOffices(rows, { city: "Umeå" }).length, 0);
});

test("filter options are distinct and sorted", () => {
  const options = officeFilterOptions(officeRows(authorities));
  assert.deepEqual(options.cities, ["Malmö", "Stockholm"]);
  assert.deepEqual(
    options.authorities.map((a) => a.slug),
    ["migrationsverket", "skatteverket"]
  );
});

test("offices link for a step's authority", () => {
  assert.equal(officesHref("/sv/se", "1177"), "/sv/se/offices?authority=1177");
  assert.equal(officesHref("/ar/se", "a b"), "/ar/se/offices?authority=a%20b");
});
