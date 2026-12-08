import { factories } from "@strapi/strapi";

/**
 * Content API for community tips (#35): read published tips, create new ones.
 * No update or delete over the content API — those are moderator actions and
 * happen in Strapi admin, which does not go through these routes.
 *
 * Grant NOTHING here to the Public role. The frontend reads and submits with
 * its server-side API token; the browser never talks to these routes.
 */
export default factories.createCoreRouter("api::community-tip.community-tip", {
  only: ["find", "findOne", "create"],
});
