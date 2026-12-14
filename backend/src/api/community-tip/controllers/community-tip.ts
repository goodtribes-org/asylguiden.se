import { factories } from "@strapi/strapi";

const UID = "api::community-tip.community-tip";
const GUIDE_UID = "api::guide.guide";
const COUNTRY_UID = "api::country.country";
const DEFAULT_COUNTRY_CODE = "se";
/** The source language of all content (beslutslogg 1). */
const SOURCE_LOCALE = "sv";

/** Hard ceiling on the tip text, also enforced by the schema and the frontend. */
export const MAX_BODY_LENGTH = 2000;
const MIN_BODY_LENGTH = 10;

type SubmitInput = {
  body: string;
  locale: string;
  guideDocumentId: string;
  stepKey: string | null;
  submittedByUserId: string;
};

const asString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/**
 * Read only the fields a submission may set. Everything else in the payload —
 * `publishedAt`, `status`, `moderationStatus`, `provenance`, `helpfulCount`,
 * `moderationNote` — is ignored, not merely validated: those are decided here.
 */
function parseSubmission(data: unknown): SubmitInput | string {
  if (!data || typeof data !== "object") return "data must be an object";
  const d = data as Record<string, unknown>;

  const body = asString(d.body)?.trim() ?? "";
  if (body.length < MIN_BODY_LENGTH || body.length > MAX_BODY_LENGTH) {
    return `body must be ${MIN_BODY_LENGTH}-${MAX_BODY_LENGTH} characters`;
  }

  const locale = asString(d.locale) ?? "";
  if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(locale)) return "locale is invalid";

  const guideDocumentId = asString(d.guideDocumentId) ?? "";
  if (!/^[A-Za-z0-9]{1,64}$/.test(guideDocumentId)) return "guideDocumentId is invalid";

  const stepKey = asString(d.stepKey);
  if (stepKey !== null && (stepKey.length === 0 || stepKey.length > 100)) {
    return "stepKey is invalid";
  }

  const submittedByUserId = asString(d.submittedByUserId) ?? "";
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(submittedByUserId)) return "submittedByUserId is invalid";

  return { body, locale, guideDocumentId, stepKey, submittedByUserId };
}

/**
 * Community tips (#35).
 *
 * The rules that keep unmoderated text off the site live HERE, on the CMS side,
 * rather than in whichever client happens to call it:
 *
 *  - `create` always makes a DRAFT. Strapi 5's document service creates drafts
 *    unless told `status: "published"`, and this controller never says that,
 *    whatever the request contains. Publishing is the moderator's act.
 *  - `moderationStatus` is always `pending`, and `provenance.verificationStatus`
 *    is always `community` — never `verified`, not even after moderation:
 *    approved means "reviewed", not "official".
 *  - `report` (#36) unpublishes a tip and sends it back to the queue.
 *  - `find`/`findOne` only ever return PUBLISHED tips. Strapi 5 otherwise lets
 *    any caller with `find` ask for `?status=draft`, which would expose the
 *    moderation queue to whoever holds a read token.
 *
 * The tip text is never logged.
 */
export default factories.createCoreController(UID, ({ strapi }) => ({
  async find(ctx) {
    ctx.query = { ...ctx.query, status: "published" };
    return super.find(ctx);
  },

  async findOne(ctx) {
    ctx.query = { ...ctx.query, status: "published" };
    return super.findOne(ctx);
  },

  async create(ctx) {
    const parsed = parseSubmission((ctx.request.body as { data?: unknown } | undefined)?.data);
    if (typeof parsed === "string") {
      return ctx.badRequest(parsed);
    }

    // The tip must be about a guide the public can actually see, in the
    // language it was written in. A draft guide is not a valid target.
    const guide = await strapi.documents(GUIDE_UID).findOne({
      documentId: parsed.guideDocumentId,
      locale: parsed.locale,
      status: "published",
      populate: { country: { fields: ["code", "locale"] }, steps: { fields: ["key"] } },
    });
    if (!guide) {
      return ctx.badRequest("guide not found");
    }

    // Steps are localized but keep their keys (beslutslogg 28). A version
    // without steps of its own shows the Swedish ones, so tips about those
    // are checked against the Swedish keys.
    let steps = (guide as { steps?: Array<{ key?: string }> }).steps ?? [];
    if (steps.length === 0 && parsed.locale !== SOURCE_LOCALE) {
      const source = await strapi.documents(GUIDE_UID).findOne({
        documentId: parsed.guideDocumentId,
        locale: SOURCE_LOCALE,
        status: "published",
        populate: { steps: { fields: ["key"] } },
      });
      steps = (source as { steps?: Array<{ key?: string }> } | null)?.steps ?? [];
    }
    const stepKeys = new Set(steps.map((s) => s.key));
    if (parsed.stepKey !== null && !stepKeys.has(parsed.stepKey)) {
      return ctx.badRequest("stepKey does not belong to the guide");
    }

    // The tip's country is the guide's, never the client's. Guides written
    // before #6 have none; they belong to the default country (#31).
    let country = (guide as { country?: { documentId: string; locale?: string | null } }).country;
    if (!country) {
      country = await strapi.db
        .query(COUNTRY_UID)
        .findOne({ where: { code: DEFAULT_COUNTRY_CODE }, select: ["documentId", "locale"] });
    }
    if (!country) {
      return ctx.badRequest("country not found");
    }

    const tip = await strapi.documents(UID).create({
      locale: parsed.locale,
      // No `status`: the document service creates a draft. Never "published".
      data: {
        body: parsed.body,
        country: { connect: [{ documentId: country.documentId, locale: country.locale ?? undefined }] },
        relatedGuide: { connect: [{ documentId: guide.documentId, locale: parsed.locale }] },
        relatedStepKey: parsed.stepKey,
        submittedByUserId: parsed.submittedByUserId,
        submittedLocale: parsed.locale,
        moderationStatus: "pending",
        helpfulCount: 0,
        provenance: { verificationStatus: "community" },
      } as any,
    });

    ctx.status = 201;
    // Only the id: the caller has no business reading the stored row back.
    ctx.body = { data: { documentId: tip.documentId } };
  },

  /**
   * A reader reported a published tip (#36). Unpublish FIRST, then mark it for
   * review: a reported tip must not stay public while the queue is worked
   * through. 404 when there is no published version — nothing to report.
   */
  async report(ctx) {
    const documentId = String(ctx.params?.documentId ?? "");
    if (!/^[A-Za-z0-9]{1,64}$/.test(documentId)) {
      return ctx.notFound();
    }

    const published = await strapi.db
      .query(UID)
      .findMany({ where: { documentId, publishedAt: { $notNull: true } }, select: ["locale"] });
    if (published.length === 0) {
      return ctx.notFound();
    }

    for (const { locale } of published) {
      await strapi.documents(UID).unpublish({ documentId, locale });
      await strapi.documents(UID).update({
        documentId,
        locale,
        data: { moderationStatus: "pending", lastReportedAt: new Date() } as any,
      });
    }
    strapi.log.info(`[community-tip] ${documentId} reported, unpublished and back to pending`);

    ctx.body = { data: { ok: true } };
  },
}));
