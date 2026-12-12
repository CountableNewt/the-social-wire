import path from "path";

import type { NextConfig } from "next";
import { resolveSocialWireApiOrigin } from "./src/lib/socialWireApiOrigin";
import { nativeOAuthMetadata } from "../../scripts/vercel-config";

const nextConfig: NextConfig = {
  output: process.env.NEXT_STANDALONE === "true" ? "standalone" : undefined,
  outputFileTracingRoot: path.join(__dirname, "../.."),
  transpilePackages: ["latr-packages"],
  env: {
    NEXT_PUBLIC_APP_ENV:
      process.env.NEXT_PUBLIC_APP_ENV ?? process.env.APP_ENV ?? "",
  },
  allowedDevOrigins: ["127.0.0.1", "[::1]"],
  async rewrites() {
    return {
      beforeFiles: [
        ...nativeOAuthMetadata.map(({ host, path }) => ({
          source: "/ios-client-metadata.json",
          has: [{ type: "host" as const, value: host.replaceAll(".", "\\.") }],
          destination: path,
        })),
        // Hosted requests are routed by Vercel Services before reaching Next.
        ...(!process.env.VERCEL ? [
          "/oauth-client-metadata.json",
          "/client-metadata.json",
          "/api/oauth/web-client-metadata",
          "/api/latr-gateway/:path+",
          "/podcast-clips/:path+",
          "/api/rss-feed",
          "/api/embed-frame",
          "/api/oembed",
          "/api/bluesky-card-thumb",
        ].map(source => ({
          source,
          destination: resolveSocialWireApiOrigin(
            undefined,
            process.env.NEXT_PUBLIC_SOCIALWIRE_API_URL || "http://127.0.0.1:8081",
          ) + source.replace(":path+", ":path*"),
        })) : []),
      ],
    };
  },
  /** Dev-only: avoid ChunkLoadError when Webpack is slow to emit large route chunks after Fast Refresh. */
  webpack: (config, { dev, isServer }) => {
    if (!isServer) {
      config.module.rules.push({ test: /@atproto[\\/](?:common[\\/]dist[\\/](?:index|logger)|repo[\\/]dist[\\/]car)\.js$/,
        use: [path.join(__dirname, "scripts/pds-proof-browser-dependencies.cjs")] });
    }
    if (dev && config.output && typeof config.output === "object") {
      config.output.chunkLoadTimeout = 180_000;
    }
    return config;
  },
  /**
   * Monorepo root so Turbopack resolves `next` from the workspace (setting this to only `apps/web`
   * breaks `next build` with package resolution errors). Development and production builds
   * both use Turbopack.
   */
  turbopack: {
    root: path.join(__dirname, "..", ".."),
    rules: {
      "**/@atproto/common/dist/index.js": { condition: "browser", loaders: ["./scripts/pds-proof-browser-dependencies.cjs"] },
      "**/@atproto/common/dist/logger.js": { condition: "browser", loaders: ["./scripts/pds-proof-browser-dependencies.cjs"] },
      "**/@atproto/repo/dist/car.js": { condition: "browser", loaders: ["./scripts/pds-proof-browser-dependencies.cjs"] },
    },
  },
  async headers() {
    return [
      {
        /**
         * Publishers only see The Social Wire in their analytics if we send a `Referer`, so pin the
         * document policy instead of inheriting whatever a browser defaults to. `origin-when-
         * cross-origin` sends bare `https://thesocialwire.app/` off-origin — never the reader's
         * in-app path — and, unlike `strict-origin-when-cross-origin`, keeps sending it to
         * publishers still served over `http:`. Outbound anchors restate this via
         * `outboundLinkProps`; hotlinked images opt out with `referrerPolicy="no-referrer"`.
         */
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "origin-when-cross-origin" },
        ],
      },
      {
        source: "/oauth-client-metadata.json",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
      {
        source: "/client-metadata.json",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
      {
        source: "/ios-client-metadata.json",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
    ];
  },
};

export default nextConfig;
