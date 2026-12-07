import { MIGRATION_SPACE_SCOPE } from "@/lib/spaceMigrationOAuthScopes";
import { describe, expect, it } from "bun:test";
import { personalSpaceAwareScopes, pdsSupportsPersonalSpaces } from "@/lib/personalSpaceCapability";
import { LATR_PERSONAL_SPACE_OAUTH_SCOPE } from "latr-packages/gateway-client";
import { PERSONAL_SPACE_SCOPE, SCHEDULE_SPACE_SCOPE } from "@/lib/personalSpaceClient";
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const mockFetch = (result: Response) => (async () => result) as unknown as typeof fetch;
describe("PDS Space capability before OAuth", () => {
  it("removes only the optional Space permission from unsupported PDS consent", () => {
    const scopes = `atproto repo:app.thesocialwire.preferences ${PERSONAL_SPACE_SCOPE} ${SCHEDULE_SPACE_SCOPE} ${MIGRATION_SPACE_SCOPE} ${LATR_PERSONAL_SPACE_OAUTH_SCOPE}`;
    expect(personalSpaceAwareScopes(scopes, false)).toBe("atproto repo:app.thesocialwire.preferences");
    expect(personalSpaceAwareScopes(scopes, true)).toBe(scopes);
  });
  it("recognizes Northsky's registered Space schema without sending credentials", async () => {
    const captured: { url: string; init: RequestInit }[] = [];
    const request = (async (url: URL, init: RequestInit) => {
      captured.push({ url: String(url), init });
      return captured.length === 1
        ? response({ error: "AuthMissing", message: "Authentication Required" }, 401)
        : response({ error: "InvalidRequest", message: 'Invalid com.atproto.space.getSpace params: Missing required key "space"' }, 400);
    }) as unknown as typeof fetch;
    expect(await pdsSupportsPersonalSpaces(new URL("https://pds.example"), request)).toBe(true);
    expect(captured.map(call => call.url)).toEqual([
      "https://pds.example/xrpc/com.atproto.space.listSpaces",
      "https://pds.example/xrpc/com.atproto.space.getSpace",
    ]);
    for (const call of captured) {
      expect(call.init.credentials).toBe("omit"); expect(call.init.redirect).toBe("error");
    }
  });
  for (const error of ["AuthMissing", "AuthRequired", "AuthenticationRequired", "InsufficientScope"]) {
    it(`does not mistake generic ${error} middleware for Spaces support`, async () => {
      await expect(pdsSupportsPersonalSpaces(new URL("https://pds.example"), mockFetch(response({ error }, 401)))).rejects.toThrow("Could not determine");
    });
  }
  it("recognizes an explicitly unimplemented getSpace behind generic authentication middleware", async () => {
    let calls = 0;
    const request = (async () => ++calls === 1
      ? response({ error: "AuthMissing" }, 401)
      : response({ error: "MethodNotImplemented" }, 501)) as unknown as typeof fetch;
    expect(await pdsSupportsPersonalSpaces(new URL("https://pds.example"), request)).toBe(false);
  });
  it("does not mistake an unrelated InvalidRequest for the Space schema", async () => {
    let calls = 0;
    const request = (async () => ++calls === 1
      ? response({ error: "AuthMissing" }, 401)
      : response({ error: "InvalidRequest", message: "Unknown method" }, 400)) as unknown as typeof fetch;
    await expect(pdsSupportsPersonalSpaces(new URL("https://pds.example"), request)).rejects.toThrow("Could not determine");
  });
  it("recognizes explicitly unimplemented Space endpoints", async () => {
    expect(await pdsSupportsPersonalSpaces(new URL("https://pds.example"), mockFetch(response({ error: "MethodNotImplemented" }, 501)))).toBe(false);
  });
  it("accepts an anonymous successful list", async () => {
    expect(await pdsSupportsPersonalSpaces(new URL("https://pds.example"), mockFetch(response({ spaces: [] })))).toBe(true);
  });
  for (const [error, status] of [["NotFound", 404], ["InternalServerError", 500], ["UnknownError", 401]] as const) {
    it(`does not downgrade OAuth permissions on ${error}`, async () => {
      await expect(pdsSupportsPersonalSpaces(new URL("https://pds.example"), mockFetch(response({ error }, status)))).rejects.toThrow("Could not determine");
    });
  }
});
