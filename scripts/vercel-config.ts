export const nativeOAuthMetadata = [
  { host: "api.testing.thesocialwire.app", path: "/oauth/native/development.json" },
  { host: "api.thesocialwire.app", path: "/oauth/native/production.json" },
];

// Preserve the original path for both browser and native requests. Keep
// shared-origin API routes explicit so unknown web paths still reach Next.
const appViewPaths = [
  "/v1/(.*)", "/xrpc/(.*)", "/.well-known/(.*)", "/oauth/scheduling/(.*)",
  "/internal/jobs/(.*)", "/internal/cron/(.*)", "/internal/schedules/(.*)",
  "/health", "/healthz", "/livez", "/ready", "/readyz", "/schemaz", "/freshness",
  "/api/oembed", "/api/embed-frame", "/api/bluesky-card-thumb", "/api/rss-feed",
  "/api/latr-gateway/(.*)", "/podcast-clips/(.*)", "/api/oauth/web-client-metadata",
  "/client-metadata.json", "/oauth-client-metadata.json",
];

// Development and Production share one maintenance dispatcher per release
// environment. Generic preview branches stay idle.
export function socialWireVercelConfig(appEnv?: string, vercelEnv?: string, gitBranch?: string) {
  const developmentPreview = vercelEnv === "preview" && appEnv === "dev" && gitBranch === "dev";
  const schedules = (vercelEnv === "production" && appEnv === "prod" && gitBranch === "main") || developmentPreview
    ? {
        maintenance: {
          schedule: appEnv === "prod" ? "*/15 * * * *" : "0 * * * *",
          path: "/internal/schedules/maintenance",
          requestMethod: "GET",
          timezone: "UTC",
          jitter: 15,
        },
      }
    : {};

  return {
    "$schema": "https://openapi.vercel.sh/vercel.json",
    git: { deploymentEnabled: { main: true, dev: true, "*": false, "**": false } },
    regions: ["sfo1"],
    env: {
      RUNTIME_MODE: "serverless",
      DATABASE_BACKEND: "turso",
      JOBS_RUNNER_MODE: "external",
    },
    services: {
      web: {
        root: "apps/web",
        framework: "nextjs",
        installCommand: "cd ../.. && bun install --frozen-lockfile",
        buildCommand: "bun ../../scripts/generate-native-oauth-metadata.ts public && bun run build",
      },
      appview: {
        root: "services/appview",
        framework: "go",
        entrypoint: "cmd/appview/main.go",
        buildCommand: "bash scripts/vercel-build.sh appview",
        functions: {
          "cmd/appview/main.go": { maxDuration: 300, regions: ["sfo1"] },
        },
      },
    },
    headers: [{
      source: "/ios-client-metadata.json",
      headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
    }],
    rewrites: [
      // Select the Web service. Its beforeFiles rewrites resolve the host-specific
      // asset using the original HTTP path and host.
      { source: "/ios-client-metadata.json", destination: { service: "web" } },
      ...appViewPaths.map(source => ({ source, destination: { service: "appview" } })),
      ...nativeOAuthMetadata.map(({ host }) => ({
        source: "/(.*)", has: [{ type: "host", value: { eq: host } }], destination: { service: "appview" },
      })),
      { source: "/(.*)", destination: { service: "web" } },
    ],
    schedules,
  };
}
