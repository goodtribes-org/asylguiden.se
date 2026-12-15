import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

// Identifies this build to the service worker (#113): the page registers
// /sw.js?v=<this>, so every deploy installs the worker again and it drops the
// previous build's caches. Fixed when the config is first loaded at build time.
const swVersion = process.env.SW_VERSION ?? Date.now().toString(36);

const nextConfig: NextConfig = {
  output: "standalone",
  env: {
    NEXT_PUBLIC_SW_VERSION: swVersion,
  },
  images: {
    remotePatterns: [
      {
        protocol: "http",
        hostname: "localhost",
        port: "1337",
        pathname: "/uploads/**",
      },
      {
        protocol: "https",
        hostname: "*.asylguiden.se",
        pathname: "/uploads/**",
      },
    ],
  },
};

export default withNextIntl(nextConfig);
