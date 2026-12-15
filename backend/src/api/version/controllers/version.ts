import { readBuildInfo, type BuildInfo } from "../../../version/build-info";

let info: BuildInfo | undefined;

/**
 * GET /api/version (#112): the commit this image was built from and when, so a
 * deploy can be verified from outside. Returns those two fields and nothing else.
 */
export default {
  async find(ctx) {
    info ??= readBuildInfo();
    ctx.set("Cache-Control", "no-store");
    ctx.body = info;
  },
};
