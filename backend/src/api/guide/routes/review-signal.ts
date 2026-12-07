/**
 * Readers report a guide step as not matching reality (#37): records the
 * counts and moves a verified guide to needs-review (#17). Called only by the
 * frontend's server-side route, which requires a signed-in user who did the
 * step; grant it to no Strapi role. The frontend's API token needs
 * `guide.reviewSignal` (or full access).
 */
export default {
  routes: [
    {
      method: "POST",
      path: "/guides/:documentId/review-signal",
      handler: "api::guide.guide.reviewSignal",
      config: {},
    },
  ],
};
