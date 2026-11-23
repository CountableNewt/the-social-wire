import { afterEach, expect, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";

import * as Gateway from "@/lib/latrGatewayClient";
import { PDSClient } from "@/lib/pdsClient";

const restores: (() => void)[] = [];
afterEach(() => restores.splice(0).reverse().forEach(restore => restore()));

test("read-later lists canonical bookmark pages and preserves gateway archive metadata", async () => {
  const session = { did: "did:plc:viewer", fetchHandler: fetch } as unknown as OAuthSession;
  const controller = new AbortController();
  const bookmark = (rkey: string, state: "unread" | "archived") => ({
    uri: `at://${session.did}/community.lexicon.bookmarks.bookmark/${rkey}`,
    cid: `bafy-${rkey}`,
    value: {
      $type: "community.lexicon.bookmarks.bookmark",
      subject: `https://example.com/${rkey}`,
      createdAt: "2026-11-22T00:00:00Z",
      tags: ["News"],
    },
    metadataRecord: {
      uri: `at://${session.did}/link.latr.bookmarks.metadata/${rkey}`,
      cid: `bafy-meta-${rkey}`,
      value: { $type: "link.latr.bookmarks.metadata", state },
    },
    preview: {
      title: "A Complete Article Title",
      description: "Article summary",
      image: "https://example.com/image.jpg",
      siteName: "Example",
      author: "Author",
    },
  });
  const request = spyOn(Gateway, "latrGatewayJson").mockResolvedValueOnce({
    bookmarks: [bookmark("active", "unread")], cursor: "next-page",
  }).mockResolvedValueOnce({ bookmarks: [bookmark("archived", "archived")] });
  restores.push(() => request.mockRestore());

  const rows = await new PDSClient(session, session.did).listMergedLatrSaves({
    state: "archived", signal: controller.signal,
  });

  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.map(([, path]) => path)).toEqual([
    "/xrpc/link.latr.bookmarks.listBookmarks?limit=50",
    "/xrpc/link.latr.bookmarks.listBookmarks?limit=50&cursor=next-page",
  ]);
  for (const [actor, , options] of request.mock.calls) {
    expect(actor).toBe(session);
    expect(options?.signal).toBe(controller.signal);
  }
  expect(rows).toHaveLength(1);
  expect(rows[0]?.itemUri).toBe(`at://${session.did}/community.lexicon.bookmarks.bookmark/archived`);
  expect(rows[0]?.state).toBe("archived");
  expect(rows[0]?.tags).toEqual(["News"]);
  expect(rows[0]?.title).toBe("A Complete Article Title");
});

test("aborted read-later loads do not request bookmark pages", async () => {
  const session = { did: "did:plc:viewer", fetchHandler: fetch } as unknown as OAuthSession;
  const controller = new AbortController();
  controller.abort();
  const request = spyOn(Gateway, "latrGatewayJson");
  restores.push(() => request.mockRestore());
  await expect(new PDSClient(session, session.did).listMergedLatrSaves({
    signal: controller.signal,
  })).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
