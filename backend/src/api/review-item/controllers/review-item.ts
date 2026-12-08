import { factories } from "@strapi/strapi";
import {
  KINDS,
  OUTCOMES,
  listSources,
  recomputeStaleness,
  recordSourceResult,
  type Kind,
  type Outcome,
} from "../../../review/freshness";
import { MAX_TEXT } from "../../../review/sources";

const UID = "api::review-item.review-item";

const HASH = /^[0-9a-f]{64}$/;
const FETCHED: ReadonlyArray<Outcome> = ["first-seen", "unchanged", "changed"];

/**
 * Review items (#17). The three actions are the freshness job's interface —
 * called by the collector with its own API token, granted to no role. Editors
 * work the list itself in the admin panel.
 *
 * Logs ids, outcomes and counts only — never page text.
 */
export default factories.createCoreController(UID as any, ({ strapi }) => ({
  async sources(ctx) {
    const data = await listSources(strapi);
    strapi.log.info(`[review] sources: ${data.length} cited URL(s)`);
    ctx.body = { data };
  },

  async sourceResult(ctx) {
    const body = (ctx.request.body as { data?: Record<string, unknown> } | undefined)?.data ?? {};
    const { url, kind, outcome, reason, httpStatus, hash, text } = body;

    if (typeof url !== "string" || url.length === 0 || url.length > 2048) {
      return ctx.badRequest("url required");
    }
    if (!KINDS.includes(kind as Kind) || !OUTCOMES.includes(outcome as Outcome)) {
      return ctx.badRequest("kind and outcome must be known values");
    }
    if (kind !== "html-page" && outcome !== "excluded") {
      return ctx.badRequest("only web pages are fetched; other kinds are excluded");
    }
    if (
      httpStatus !== undefined &&
      httpStatus !== null &&
      !(Number.isInteger(httpStatus) && (httpStatus as number) >= 100 && (httpStatus as number) <= 599)
    ) {
      return ctx.badRequest("httpStatus must be an HTTP status code");
    }
    const fetched = FETCHED.includes(outcome as Outcome);
    if (fetched && (typeof hash !== "string" || !HASH.test(hash) || typeof text !== "string")) {
      return ctx.badRequest("hash and text required for a fetched page");
    }
    if (typeof text === "string" && text.length > MAX_TEXT) {
      return ctx.badRequest(`text longer than ${MAX_TEXT} characters`);
    }

    const result = await recordSourceResult(strapi, {
      url,
      kind: kind as Kind,
      outcome: outcome as Outcome,
      reason: typeof reason === "string" ? reason.slice(0, 250) : "",
      ...(typeof httpStatus === "number" ? { httpStatus } : {}),
      ...(fetched ? { hash: hash as string, text: text as string } : {}),
    });

    if (result.status === "unknown-source") {
      return ctx.notFound("no content cites this URL");
    }

    if (result.flagged > 0) {
      strapi.log.info(
        `[review] source ${result.outcome}: ${result.flagged} item(s) flagged, ${result.movedToReview} verified → needs-review`,
      );
    }
    ctx.body = { data: result };
  },

  async recomputeStaleness(ctx) {
    const summary = await recomputeStaleness(strapi);
    strapi.log.info(
      `[review] staleness: ${summary.checked} checked, ${summary.neverVerified} never verified, ` +
        `${summary.stale} stale (${summary.movedToReview} verified → needs-review), ${summary.resolved} resolved`,
    );
    ctx.body = { data: summary };
  },
}));
