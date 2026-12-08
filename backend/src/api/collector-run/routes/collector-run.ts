import { factories } from "@strapi/strapi";

/**
 * Read and upsert only (#39): the collector looks its row up by `key` and
 * creates or updates it. No role is granted these by default, so the routes
 * answer 403 to anyone without a token that has them — nothing is public.
 */
export default factories.createCoreRouter("api::collector-run.collector-run", {
  only: ["find", "findOne", "create", "update"],
});
