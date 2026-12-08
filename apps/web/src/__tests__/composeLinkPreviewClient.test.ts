import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Gateway from "@/lib/socialWireGatewayClient";
import { composeLinkPreview, fetchComposeLinkPreview, parseLinkPreview } from "@/lib/composeLinkPreviewClient";

const url = "https://blog.example.test/post";
const session = { did: "did:plc:alice" } as unknown as OAuthSession;
let restore: (() => void) | undefined;
afterEach(() => { restore?.(); restore = undefined; });
function respond(response: Response) {
  const spy = spyOn(Gateway, "gatewayFetch").mockResolvedValue(response);
  restore = () => spy.mockRestore();
  return spy;
}

describe("composer link preview client", () => {
  it("requests the AppView XRPC method and maps its fields to a composer card", async () => {
    const gateway = respond(Response.json({ url, title: "Real Title", description: "Real summary", image: "https://blog.example.test/og.png", documentUri: "at://did:plc:bob/site.standard.document/post" }));
    expect(await fetchComposeLinkPreview(session, url)).toEqual({ uri: url, title: "Real Title", description: "Real summary", image: "https://blog.example.test/og.png" });
    expect(gateway.mock.calls[0]![1]).toBe(`/xrpc/app.thesocialwire.publication.getLinkPreview?${new URLSearchParams({ url })}`);
  });
  it("treats pages without metadata as having no preview", async () => {
    respond(Response.json({ error: "Not Found" }, { status: 404 }));
    expect(await fetchComposeLinkPreview(session, url)).toBeNull();
  });
  it("surfaces temporary upstream failures", async () => {
    respond(Response.json({ error: "Bad Gateway" }, { status: 502 }));
    await expect(fetchComposeLinkPreview(session, url)).rejects.toThrow("temporarily unavailable");
  });
  it("falls back to the hostname and drops insecure images", () => {
    expect(composeLinkPreview(parseLinkPreview({ url, description: "Only text", image: "http://blog.example.test/og.png" }), url)).toEqual({ uri: url, title: "blog.example.test", description: "Only text" });
    expect(parseLinkPreview({ url })).toBeNull();
    expect(parseLinkPreview({ url, title: "Story", siteName: "Blog" })).toEqual({ title: "Story", siteName: "Blog" });
  });
});
