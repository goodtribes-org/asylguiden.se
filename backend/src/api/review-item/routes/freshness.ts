/**
 * The freshness monitor's three calls (#17), for the collector's API token
 * only: grant `review-item.sources`, `review-item.sourceResult` and
 * `review-item.recomputeStaleness` to that token, and to no role.
 *
 * There is deliberately no core router for review items: editors work the list
 * in the admin panel, and `GET /review-items/:id` would shadow `/sources`.
 */
export default {
  routes: [
    {
      method: "GET",
      path: "/review-items/sources",
      handler: "api::review-item.review-item.sources",
      config: {},
    },
    {
      method: "POST",
      path: "/review-items/source-result",
      handler: "api::review-item.review-item.sourceResult",
      config: {},
    },
    {
      method: "POST",
      path: "/review-items/recompute-staleness",
      handler: "api::review-item.review-item.recomputeStaleness",
      config: {},
    },
  ],
};
