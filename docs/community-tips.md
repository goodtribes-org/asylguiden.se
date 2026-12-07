# Community tips (#35)

Tips from signed-in users about a guide or one of its steps. This page records
the decisions an editor or operator needs: submission (#35), and personal-data
scrubbing, moderation and reports (#36).

## Nothing is public until an editor publishes it

- A submission is created in Strapi as a **draft**, with
  `moderationStatus: pending` and `provenance.verificationStatus: community`.
  Strapi's `community-tip` controller sets all three itself and ignores
  whatever the caller sends, including `status=published`.
- **Publication is the gate.** The public site only ever reads published tips,
  and the content API's `find`/`findOne` for `community-tip` refuse
  `?status=draft`. `moderationStatus` is editorial metadata (why something was
  rejected), not the thing that hides a tip.
- `verificationStatus` stays `community` for ever — approved means "reviewed
  by an editor", never "official". Do not set `verified` on a tip.
- The content API has no update or delete route for tips; editors work in
  Strapi admin.

## Permissions

- **Public role: grant nothing on `community-tip`.** The browser never talks
  to Strapi for tips. The frontend reads published tips and submits new ones
  server-side, through `POST /api/community-tip` in Next.js, which checks the
  session, validates, rate-limits and forwards.
- Optionally create a custom API token with only `community-tip.create` and
  `community-tip.report` and set it as `STRAPI_COMMUNITY_TIP_TOKEN` in the
  frontend's environment. Without it the routes fall back to
  `STRAPI_API_TOKEN`.

## Who submitted a tip

`submittedByUserId` is **not** the NextAuth user id. It is a pseudonym: an HMAC
of the user id keyed with the frontend's auth secret (`AUTH_SECRET` /
`NEXTAUTH_SECRET`). Consequences:

- A moderator can see that several tips came from the same person, but cannot
  look the person up — the raw id, which the frontend's database ties to an
  e-mail address, is never stored in Strapi.
- There is no foreign key and no cascade: the users live in the frontend's
  Prisma database, the tips in Strapi. Do not try to join them.
- The field is `private` in Strapi and never appears in API responses.
- Rotating the auth secret changes every pseudonym from then on; old tips keep
  their old one.

## When a user deletes their account

**Decision: tips are kept, anonymous.** A published tip is reviewed content and
contains no identity. Once the account is gone, nothing — not even the
frontend — can recompute the pseudonym, so the tips cannot be tied back to the
person. If a user asks for their tips to be removed *before* deleting the
account, compute their pseudonym server-side and delete the tips carrying it in
Strapi admin.

## Moderating (for editors)

The queue is Strapi's own list view: **Content Manager → Community tip**. The
columns (tip text, status, guide, step, language, reported, created) and the
oldest-first sort are set in code on every boot
(`backend/src/api/community-tip/moderation.ts`) — change them there, not in
admin. To see only the queue, add the filter *moderationStatus is pending*
and bookmark the page.

- **Approve = Publish.** Publishing sets `moderationStatus` to `approved` and
  keeps `verificationStatus` at `community`. The tip then shows on its guide
  page and in search.
- **Reject** = set `moderationStatus` to `rejected`, write why in
  `moderationNote` (internal, never public), and save. Saving a tip as
  `pending` or `rejected` also unpublishes it if it was live.
- **Assume the scrubber missed something.** Personnummer, samordningsnummer,
  case numbers, phone numbers, e-mail and street addresses are masked at
  submission (`[personnummer]`, `[telefonnummer]` …), but names — of case
  officers, of other people — cannot be detected. Read every tip in full, and
  reject rather than edit out personal data ([content/moderera.md](content/moderera.md)).
- `submittedByUserId` is the contributor's pseudonym: the same value means the
  same person.

## Personal data (#36)

- `frontend/src/lib/pii.ts` is the site's one scrubber (the chat, #29, should
  use it too). Digits are normalised first, so numbers written with Arabic-Indic
  (٠-٩) or Persian (۰-۹) digits are caught like 0-9.
- The form warns while the user types — what was found and why it matters —
  and never blocks. Whatever is still there when they send is masked in the
  Next.js route **before** the tip is sent to Strapi: the unmasked text never
  reaches the database.
- Authority switchboards (Migrationsverket 0771-235 235 etc.), fees, form
  numbers, dates and durations are deliberately not flagged; see the false-alarm
  test in `pii.test.ts` (`npm test --workspace=frontend`).

## Reports

Every published tip has a *Report* link (signed-in users, 10 reports an hour).
A report **unpublishes the tip immediately**, sets it back to `pending` and
stamps `lastReportedAt`; it is back in the queue. Unpublish first, review after:
a wrongly hidden tip can be republished, a published personnummer cannot be
unseen.

## Search

Only published **and** approved tips are indexed, always as
`verificationStatus: community`, linking to the guide's tips section. They are
maintained by `backend/src/search/sync.ts` rather than the Meilisearch plugin,
whose delete hook fails on unpublish in Strapi 5 — a reported tip must leave the
index at once. (Since #78 the same applies to every searchable type.) Search highlights are escaped before they are rendered
(`frontend/src/lib/highlight.ts`), so tip text can never become markup.

## Translation

There is no translation pipeline yet (#15/#16). A tip is a document in the
language it was written in (`submittedLocale`), not the source of a translation
set. When the pipeline exists, a machine-translated tip must keep
`verificationStatus: community` **and** be marked as machine-translated: the
reader must see both.

## Abuse limits

The submit route accepts at most 16 KB per request and 2000 characters of tip
text, has a honeypot field, and allows 5 tips an hour / 20 a day per account
(in memory, per frontend process). The tip text is never logged.
