import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { NextRequest } from "next/server";
import { config, proxy } from "@/proxy";

const env: Record<string, string | undefined> = process.env;
const original = env.NEXT_PUBLIC_APP_ENV;
afterEach(() => {
  if (original === undefined) delete env.NEXT_PUBLIC_APP_ENV;
  else env.NEXT_PUBLIC_APP_ENV = original;
});
test("server proxy only matches media routes", () => {
  const matched = ["/media", "/media/", "/media/nested", "/media?_rsc=transition"];
  const allowed = ["/articles", "/analytics", "/live-post", "/livestream", "/brand-accounts", "/content-calendar", "/scheduling", "/podcasts", "/social", "/social/messages", "/podcast-clips/one", "/read", "/me", "/articles-other"];
  const script = `
    const { unstable_doesMiddlewareMatch } = require("next/experimental/testing/server");
    const { config, paths } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    process.stdout.write(JSON.stringify(paths.map(path => unstable_doesMiddlewareMatch({ config, url: "https://thesocialwire.app" + path }))));
  `;
  const matches = JSON.parse(execFileSync(process.execPath, ["-e", script], {
    input: JSON.stringify({ config, paths: [...matched, ...allowed] }), encoding: "utf8",
  }));
  expect(matches).toEqual([...matched.map(() => true), ...allowed.map(() => false)]);
});

for (const environment of ["prod", "dev", "local"]) test(`live workspaces pass through in ${environment}`, () => {
  env.NEXT_PUBLIC_APP_ENV = environment;
  for (const section of ["articles", "analytics", "live-post", "livestream", "brand-accounts", "content-calendar", "scheduling", "podcasts"]) {
    const response = proxy(new NextRequest(`https://thesocialwire.app/${section}/nested`));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  }
});

test("retired Media routes stay unavailable", () => {
  expect(proxy(new NextRequest("https://thesocialwire.app/media/streams")).headers.get("x-middleware-next")).toBe("1");
  expect(proxy(new NextRequest("https://thesocialwire.app/media/minis")).headers.get("x-middleware-next")).toBe("1");
  for (const path of ["media", "media/photos", "media/short-videos"]) {
    expect(proxy(new NextRequest(`https://thesocialwire.app/${path}`)).status).toBe(404);
  }
});
