import { describe, expect, it } from "bun:test";

import { latrGatewayProxyPath } from "@/lib/latrGatewayProxyPath";

describe("latrGatewayProxyPath", () => {
  it("maps gateway paths to the same-origin proxy route", () => {
    expect(latrGatewayProxyPath("/xrpc/link.latr.bookmarks.listBookmarks")).toBe("/api/latr-gateway/xrpc/link.latr.bookmarks.listBookmarks");
    expect(latrGatewayProxyPath("xrpc/link.latr.preview.getOpenGraph?url=https://example.com")).toBe(
      "/api/latr-gateway/xrpc/link.latr.preview.getOpenGraph?url=https://example.com"
    );
  });
});
