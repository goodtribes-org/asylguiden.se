# Community tips (#35)

Tips from signed-in users about a guide or one of its steps. This page records
the decisions an editor or operator needs; the moderation workflow itself is
#36.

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
  set it as `STRAPI_COMMUNITY_TIP_TOKEN` in the frontend's environment. Without
  it the route falls back to `STRAPI_API_TOKEN`.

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

## Abuse limits

The submit route accepts at most 16 KB per request and 2000 characters of tip
text, has a honeypot field, and allows 5 tips an hour / 20 a day per account
(in memory, per frontend process). The tip text is never logged.
