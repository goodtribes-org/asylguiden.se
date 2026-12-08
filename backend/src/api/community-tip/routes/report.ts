/**
 * Report a published tip (#36): unpublishes it and puts it back in the
 * moderation queue. Called only by the frontend's server-side route, which
 * requires a signed-in user and rate-limits; grant it to no Strapi role.
 */
export default {
  routes: [
    {
      method: "POST",
      path: "/community-tips/:documentId/report",
      handler: "api::community-tip.community-tip.report",
      config: {},
    },
  ],
};
