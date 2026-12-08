import { factories } from "@strapi/strapi";

/**
 * Read only (#17). The freshness job writes source checks through the
 * review-item routes, never directly. No role is granted these by default, so
 * they answer 403 to anyone without a token that has them — nothing is public.
 */
export default factories.createCoreRouter("api::source-check.source-check", {
  only: ["find", "findOne"],
});
