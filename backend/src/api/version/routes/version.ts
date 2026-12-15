/**
 * Public, read-only build version (#112). `auth: false` makes it reachable
 * without a token or a users-permissions grant; it returns only the commit and
 * the build time (see src/version/build-info.ts). No content type behind it.
 */
export default {
  routes: [
    {
      method: "GET",
      path: "/version",
      handler: "api::version.version.find",
      config: {
        auth: false,
      },
    },
  ],
};
