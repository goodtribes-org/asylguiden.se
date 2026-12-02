import type { Core } from "@strapi/strapi";

const UID = "api::community-tip.community-tip";

/**
 * Moderation rules for community tips (#36), as document-service middleware so
 * they hold for Strapi admin, the REST controller and any script alike.
 *
 *  - Publishing IS approving. A publish sets `moderationStatus: approved` on
 *    the draft first, so the published copy carries it — the editor does one
 *    thing, not two that can disagree. It also puts
 *    `provenance.verificationStatus` back to `community` if anyone changed it:
 *    approved means "reviewed by an editor", never "official".
 *  - Saving a tip as `pending` or `rejected` unpublishes it. Rejecting a tip
 *    that is live takes it off the site in the same step.
 *
 * Search follows publication: src/search/sync.ts re-indexes a tip on every
 * write, keeping only published AND approved versions, so nothing here touches
 * the index directly.
 */
export function registerCommunityTipModeration(strapi: Core.Strapi): void {
  strapi.documents.use(async (context, next) => {
    if (context.uid !== UID) return next();

    if (context.action === "publish") {
      const { documentId, locale } = (context.params ?? {}) as {
        documentId?: string;
        locale?: string;
      };
      if (documentId) {
        const drafts = await strapi.documents(UID).findMany({
          filters: { documentId },
          locale: locale ?? "*",
          status: "draft",
          populate: ["provenance"],
        } as any);
        for (const draft of drafts as any[]) {
          const { id: _id, ...provenance } = draft.provenance ?? {};
          await strapi.documents(UID).update({
            documentId,
            locale: draft.locale,
            data: {
              moderationStatus: "approved",
              provenance: { ...provenance, verificationStatus: "community" },
            } as any,
          });
        }
      }
      return next();
    }

    const result = await next();

    if (context.action === "update") {
      const params = (context.params ?? {}) as {
        documentId?: string;
        locale?: string;
        data?: { moderationStatus?: string };
      };
      const status = params.data?.moderationStatus;
      if (params.documentId && (status === "pending" || status === "rejected")) {
        await strapi.documents(UID).unpublish({
          documentId: params.documentId,
          locale: params.locale,
        } as any);
      }
    }

    return result;
  });
}

/**
 * The moderation queue is Strapi's own list view for `community-tip` (#36) —
 * no custom admin app. Configured here, as code, so it is the same in every
 * environment: the tip text, its status and what it is about (guide title,
 * step key) as columns, oldest first. Re-applied on every boot; change it here,
 * not in admin.
 *
 * Never throws: a missing content-manager service must not stop the CMS.
 */
export async function configureModerationQueue(strapi: Core.Strapi): Promise<void> {
  try {
    const contentTypes = strapi.plugin("content-manager")?.service("content-types");
    const contentType = contentTypes?.findContentType(UID);
    if (!contentType) return;

    const current = await contentTypes.findConfiguration(contentType);
    const metadatas = { ...current.metadatas };
    const describe = (field: string, description: string) => {
      if (!metadatas[field]) return;
      metadatas[field] = {
        ...metadatas[field],
        edit: { ...metadatas[field].edit, description },
      };
    };
    describe(
      "moderationStatus",
      "Godkänn = Publicera (sätts då till approved). Avslå = välj rejected, skriv en anteckning och spara. pending/rejected avpublicerar tipset.",
    );
    describe("moderationNote", "Intern anteckning — visas aldrig publikt.");
    describe(
      "submittedByUserId",
      "Pseudonym, inte ett användar-id. Samma värde = samma person. Kan inte kopplas till e-post härifrån.",
    );
    describe("lastReportedAt", "Satt när en läsare har anmält tipset. Ett anmält tips avpubliceras direkt.");
    describe(
      "body",
      "Personnummer, telefon, e-post m.m. är maskerade vid inskick — men namn och annat känsligt kan finnas kvar. Läs allt.",
    );
    if (metadatas.relatedGuide) {
      metadatas.relatedGuide = {
        ...metadatas.relatedGuide,
        edit: { ...metadatas.relatedGuide.edit, mainField: "title" },
      };
    }

    await contentTypes.updateConfiguration(contentType, {
      settings: { ...current.settings, defaultSortBy: "createdAt", defaultSortOrder: "ASC" },
      metadatas,
      layouts: {
        ...current.layouts,
        list: [
          "id",
          "body",
          "moderationStatus",
          "relatedGuide",
          "relatedStepKey",
          "submittedLocale",
          "lastReportedAt",
          "createdAt",
        ],
      },
    });
  } catch (error) {
    strapi.log.error(`[community-tip] could not configure the moderation list view: ${error}`);
  }
}
