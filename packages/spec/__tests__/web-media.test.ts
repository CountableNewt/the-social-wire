import { expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { registeredGoRoutes } from "./helpers/goRoutes";

it("serves public web media through Go with matching OpenAPI and Bruno contracts", () => {
  const routes = registeredGoRoutes(path => path.includes("/internal/webmedia/"));
  const document = Bun.YAML.parse(readFileSync(join(import.meta.dir, "../openapi.yaml"), "utf8")) as {
    paths: Record<string, { get: { security: unknown[] } }>;
  };
  for (const name of ["rss-feed", "oembed", "embed-frame", "bluesky-card-thumb"]) {
    const path = `/api/${name}`;
    expect(routes.has(`GET ${path}`)).toBe(true);
    expect(document.paths[path]?.get.security).toEqual([]);
    const request = readFileSync(join(import.meta.dir, `../../../services/appview/bruno/Media/${name}.bru`), "utf8");
    expect(request).toContain(`{{baseUrl}}${path}?url=`);
  }
});
