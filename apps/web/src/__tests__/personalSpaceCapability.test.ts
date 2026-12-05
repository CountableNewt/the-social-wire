import { describe, expect, it } from "bun:test";
import { personalSpaceAwareScopes, pdsSupportsPersonalSpaces } from "@/lib/personalSpaceCapability";
import { LATR_PERSONAL_SPACE_OAUTH_SCOPE } from "latr-packages/gateway-client";
import { PERSONAL_SPACE_SCOPE } from "@/lib/personalSpaceClient";
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const mockFetch = (result: Response) => (async () => result) as unknown as typeof fetch;
describe("PDS Space capability before OAuth", () => {
  it("removes only the optional Space permission from unsupported PDS consent", () => {
    const scopes = `atproto repo:app.thesocialwire.preferences ${PERSONAL_SPACE_SCOPE} ${LATR_PERSONAL_SPACE_OAUTH_SCOPE}`;
    expect(personalSpaceAwareScopes(scopes, false)).toBe("atproto repo:app.thesocialwire.preferences");
    expect(personalSpaceAwareScopes(scopes, true)).toBe(scopes);
  });
  it("recognizes an authenticated endpoint without sending credentials", async () => {
    let captured: RequestInit | undefined;
    const request = (async (url: URL, init: RequestInit) => {
      expect(String(url)).toBe("https://pds.example/xrpc/com.atproto.space.listSpaces"); captured = init;
      return response({ error: "AuthRequired" }, 401);
    }) as unknown as typeof fetch;
    expect(await pdsSupportsPersonalSpaces(new URL("https://pds.example"), request)).toBe(true);
    expect(captured?.credentials).toBe("omit"); expect(captured?.redirect).toBe("error");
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
