import { factories } from "@strapi/strapi";

const UID = "api::guide.guide";
const PROVENANCE_UID = "shared.provenance";

type Signal = { notAccurate: number; reports: number; updatedOn: string };

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 1_000_000;

/**
 * Guides. Core CRUD plus one action:
 *
 * `reviewSignal` (#37 → #17): the frontend reports that enough signed-in
 * readers who did a step say the guide did not match reality. This records the
 * counts in the private `userReportSignals` field and moves a `verified` guide
 * to `needs-review` — the one status automation may set (decision 5).
 *
 *  - It NEVER writes `lastVerifiedAt`, `verifiedBy` or `verified`.
 *  - Any other status (`needs-review`, `machine-draft`, `community`) is left
 *    as it is: only "a human said this is right" is something the readers'
 *    signal can contradict.
 *  - Both the draft and the published version are updated directly, field by
 *    field, so the signal neither publishes an editor's pending draft nor
 *    rewrites the rest of the provenance component.
 *  - Counts only. Who reported is not sent and not stored.
 *
 * Called only by the frontend's server; grant it to no Strapi role.
 */
export default factories.createCoreController(UID, ({ strapi }) => ({
  async reviewSignal(ctx) {
    const documentId = String(ctx.params?.documentId ?? "");
    if (!/^[A-Za-z0-9]{1,64}$/.test(documentId)) {
      return ctx.notFound();
    }

    const data = (ctx.request.body as { data?: Record<string, unknown> } | undefined)?.data ?? {};
    const stepKey = typeof data.stepKey === "string" ? data.stepKey : "";
    const { notAccurate, reports } = data;
    if (stepKey.length === 0 || stepKey.length > 100 || !isCount(notAccurate) || !isCount(reports)) {
      return ctx.badRequest("stepKey, notAccurate and reports required");
    }
    if (notAccurate < 1 || notAccurate > reports) {
      return ctx.badRequest("counts are inconsistent");
    }

    const rows = (await strapi.db.query(UID).findMany({
      where: { documentId },
      select: ["id", "userReportSignals"],
      populate: { provenance: true, steps: true },
    })) as Array<{
      id: number;
      userReportSignals?: Record<string, Signal> | null;
      provenance?: { id: number; verificationStatus?: string } | null;
      steps?: Array<{ key?: string }> | null;
    }>;
    if (rows.length === 0) {
      return ctx.notFound();
    }
    if (!rows.some((r) => (r.steps ?? []).some((s) => s.key === stepKey))) {
      return ctx.badRequest("stepKey does not belong to the guide");
    }

    let movedToReview = false;
    for (const row of rows) {
      if (row.provenance?.verificationStatus === "verified") {
        await strapi.db
          .query(PROVENANCE_UID as any)
          .update({ where: { id: row.provenance.id }, data: { verificationStatus: "needs-review" } });
        movedToReview = true;
      }
    }

    const previous = rows.find((r) => r.userReportSignals && typeof r.userReportSignals === "object")?.userReportSignals ?? {};
    const signals: Record<string, Signal> = {
      ...previous,
      [stepKey]: { notAccurate, reports, updatedOn: new Date().toISOString().slice(0, 10) },
    };
    // updateMany on the guide rows also re-syncs the search index (#78), which
    // carries verificationStatus.
    await strapi.db.query(UID).updateMany({ where: { documentId }, data: { userReportSignals: signals } as any });

    // Content ids and counts only — there is no user in this request.
    strapi.log.info(
      `[guide] ${documentId} step "${stepKey}": ${notAccurate}/${reports} readers report it does not match` +
        (movedToReview ? "; verified → needs-review" : ""),
    );

    ctx.body = { data: { ok: true, movedToReview } };
  },
}));
