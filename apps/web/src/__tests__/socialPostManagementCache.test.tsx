import { afterEach, expect, spyOn, test } from "bun:test";
import { act, cleanup, render, screen } from "@testing-library/react";
import { dehydrate, hydrate, QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import { AppBskyFeedPost, jsonToLex, type AppBskyFeedDefs } from "@atproto/api";
import { managedSocialPost, rememberSocialPostChange, socialPostManagementKey } from "@/lib/socialPostManagementCache";
import { useManagedSocialPost } from "@/hooks/useManagedSocialPost";
import { prepareSocialQueryPersistence, restoreSocialQueryData, shouldPersistSocialQuery } from "@/lib/socialQueryPersist";
const did = "did:plc:owner", other = "did:plc:other";
const key = ["blueskySocial", did, "timeline", "cache-v1", "following", "", []];
const post: AppBskyFeedDefs.PostView = { uri: `at://${did}/app.bsky.feed.post/test`, cid: "old", author: { did, handle: "owner.test" }, record: { $type: "app.bsky.feed.post", text: "Original", createdAt: "2026-12-01T00:00:00Z" }, indexedAt: "2026-12-01T00:00:00Z", likeCount: 5, viewer: { like: `at://${did}/app.bsky.feed.like/like` } };
const edited = { ...post, cid: "new", record: { ...post.record, text: "Edited", originalText: "Original", updatedAt: "2026-12-01T00:01:00Z" }, likeCount: 0, viewer: {} };
const neighbor = { ...post, uri: `at://${other}/app.bsky.feed.post/neighbor`, author: { did: other, handle: "other.test" } };
const source: InfiniteData<{ feed: AppBskyFeedDefs.FeedViewPost[]; cursor: string }> = { pages: [{ feed: [{ post }, { post: neighbor, reply: { parent: { ...post, $type: "app.bsky.feed.defs#postView" }, root: { ...post, $type: "app.bsky.feed.defs#postView" } } }], cursor: "next" }, { feed: [{ post: neighbor }], cursor: "last" }], pageParams: [undefined, "next"] };
function persisted(cache: QueryClient) {
 const snapshot = prepareSocialQueryPersistence({ timestamp: Date.now(), buster: "", clientState: dehydrate(cache, { shouldDehydrateQuery: shouldPersistSocialQuery }) });
 const restored = new QueryClient(); hydrate(restored, structuredClone(snapshot.clientState), { defaultOptions: { deserializeData: restoreSocialQueryData } }); return { snapshot, restored };
}
afterEach(cleanup);
test("edits replace loaded records without moving timeline pages or touching another viewer", () => {
 const cache = new QueryClient(); const otherKey = ["blueskySocial", other, ...key.slice(2)]; cache.setQueryData(key, source); cache.setQueryData(otherKey, source);
 cache.setQueryData(["blueskySocial", did, "engagement", 0, post.cid, post.uri], { likeCount: 8, like: "old-like" });
 rememberSocialPostChange(cache, did, post.uri, { deleted: false, post: edited });
 const result = cache.getQueryData<typeof source>(key)!;
 expect(result.pages[0]!.feed.map(row => row.post.uri)).toEqual(source.pages[0]!.feed.map(row => row.post.uri));
 expect(result.pages.map(page => page.cursor)).toEqual(["next", "last"]); expect(result.pageParams).toEqual(source.pageParams);
 expect(result.pages[0]!.feed[0]!.post).toEqual(edited); expect(result.pages[0]!.feed[1]!.reply?.parent).toEqual(expect.objectContaining({ cid: "new" }));
 expect(result.pages[1]).toBe(source.pages[1]); expect(cache.getQueryData<typeof source>(otherKey)).toBe(source);
 expect(cache.getQueryData<unknown>(["blueskySocial", did, "engagement", 0, post.cid, post.uri])).toEqual({}); cache.clear();
});
test("deletion removes primary rows and marks surviving reply context unavailable", () => {
 const cache = new QueryClient(); cache.setQueryData(key, source); rememberSocialPostChange(cache, did, post.uri, { deleted: true });
 const result = cache.getQueryData<typeof source>(key)!;
 expect(result.pages[0]!.feed.map(row => row.post.uri)).toEqual([neighbor.uri]); expect(result.pages[0]!.feed[0]!.reply?.parent).toEqual({ $type: "app.bsky.feed.defs#notFoundPost", uri: post.uri, notFound: true }); expect(result.pageParams).toEqual(source.pageParams); cache.clear();
});
test("fresh indexed CID resumes live engagement while stale source uses the successful edit", () => {
 expect(managedSocialPost(post, { deleted: false, post: edited })).toBe(edited);
 const indexed = { ...edited, likeCount: 12 }; expect(managedSocialPost(indexed, { deleted: false, post: edited })).toBe(indexed);
 expect(managedSocialPost(post, { deleted: true })).toBeUndefined();
});
for (const deletion of [false, true]) test(`${deletion ? "deleted" : "edited"} posts cannot resurrect from stale in-flight responses after reload`, () => {
 const cache = new QueryClient(); cache.setQueryData(key, source); rememberSocialPostChange(cache, did, post.uri, deletion ? { deleted: true } : { deleted: false, post: edited });
 // Simulate a response that started before the successful write and arrived later.
 cache.setQueryData(key, source);
 const { restored } = persisted(cache); const result = restored.getQueryData<typeof source>(key)!;
 expect(result.pages[0]!.feed.some(row => row.post.uri === post.uri)).toBe(!deletion);
 if (!deletion) expect(result.pages[0]!.feed[0]!.post.record.text).toBe("Edited");
 expect(restored.getQueryData<unknown>(socialPostManagementKey(did, post.uri))).toEqual(deletion ? { deleted: true } : { deleted: false, post: edited }); cache.clear(); restored.clear();
});
test("persisted overlays are bounded and old or unreferenced viewer changes are pruned", () => {
 const cache = new QueryClient(); cache.setQueryData(key, source);
 for (let i = 0; i < 105; i++) cache.setQueryData(socialPostManagementKey(did, `at://${did}/app.bsky.feed.post/${i}`), { deleted: true }, { updatedAt: Date.now() + i });
 cache.setQueryData(socialPostManagementKey(did, `at://${did}/app.bsky.feed.post/expired`), { deleted: true }, { updatedAt: Date.now() - 8 * 86400000 });
 cache.setQueryData(socialPostManagementKey(other, neighbor.uri), { deleted: true });
 const { snapshot, restored } = persisted(cache); const changes = snapshot.clientState.queries.filter(query => query.queryKey[2] === "postManagement");
 expect(changes).toHaveLength(100); expect(changes.every(query => query.queryKey[1] === did)).toBe(true);
 expect(changes.some(query => String(query.queryKey[4]).endsWith("/expired"))).toBe(false); expect(changes.some(query => String(query.queryKey[4]).endsWith("/0"))).toBe(false);
 cache.clear(); restored.clear();
});
test("management changes are validated and remain scoped to their record owner", () => {
 expect(shouldPersistSocialQuery({ queryKey: socialPostManagementKey(other, post.uri), state: { data: { deleted: true } } })).toBe(false);
 expect(shouldPersistSocialQuery({ queryKey: socialPostManagementKey(did, post.uri), state: { data: { deleted: false, post: neighbor } } })).toBe(false);
});
function Probe({ viewer = did }: { viewer?: string }) { const current = useManagedSocialPost(post, viewer); return <p>{current ? current.record.text as string : "Deleted"}</p>; }
test("hook works without a provider and follows viewer changes without leaking overlays", () => {
 const view = render(<Probe />); expect(screen.getByText("Original")).toBeTruthy(); view.unmount();
 const cache = new QueryClient(); const mounted = render(<QueryClientProvider client={cache}><Probe /></QueryClientProvider>);
 act(() => rememberSocialPostChange(cache, did, post.uri, { deleted: true })); expect(screen.getByText("Deleted")).toBeTruthy();
 mounted.rerender(<QueryClientProvider client={cache}><Probe viewer={other} /></QueryClientProvider>); expect(screen.getByText("Original")).toBeTruthy(); cache.clear();
});

 test("edited media survives persisted overlay serialization with SDK blob references", () => {
 const cache = new QueryClient(); cache.setQueryData(key, source);
 const record = jsonToLex({ $type: "app.bsky.feed.post", text: "Edited Photo", createdAt: "2026-12-01T00:00:00Z", embed: { $type: "app.bsky.embed.images", images: [{ alt: "A mountain", image: { $type: "blob", ref: { $link: "bafkreigh2akiscaildcv6ubnt36d2bk6bj3fx3xpq6xfj2vgtz3yqjv2zy" }, mimeType: "image/jpeg", size: 11 } }] } });
 rememberSocialPostChange(cache, did, post.uri, { deleted: false, post: { ...edited, record: record as AppBskyFeedPost.Record } });
 const { restored } = persisted(cache);
 const change = restored.getQueryData<{ deleted: false; post: AppBskyFeedDefs.PostView }>(socialPostManagementKey(did, post.uri))!;
 expect(AppBskyFeedPost.validateRecord(change.post.record).success).toBe(true);
 cache.clear(); restored.clear();
});
test("persistence keeps fresh indexed engagement after the edit reaches AppView", () => {
 const cache = new QueryClient(); cache.setQueryData(key, source); rememberSocialPostChange(cache, did, post.uri, { deleted: false, post: edited });
 cache.setQueryData(key, { ...source, pages: [{ feed: [{ post: { ...edited, likeCount: 12 } }], cursor: "next" }] });
 const { restored } = persisted(cache); expect(restored.getQueryData<typeof source>(key)!.pages[0]!.feed[0]!.post.likeCount).toBe(12);
 cache.clear(); restored.clear();
});

test("loading unrelated queries never rereads the edit overlays for a large feed", () => {
  const cache = new QueryClient();
  const snapshot = spyOn(cache, "getQueryData");
  function Row({ index }: { index: number }) {
    const result = useManagedSocialPost({ ...post, uri: post.uri + index }, did);
    return <span>{result?.cid ?? "deleted"}</span>;
  }
  const rows = Array.from({ length: 150 }, (_, index) => <Row key={index} index={index} />);
  const view = render(<QueryClientProvider client={cache}>{rows}</QueryClientProvider>);
  snapshot.mockClear();
  act(() => {
    for (let index = 0; index < 30; index++) cache.setQueryData(["thread", index], { index });
  });
  expect(snapshot).not.toHaveBeenCalled();
  act(() => cache.setQueryData(socialPostManagementKey(did, post.uri + 17), { deleted: true }));
  expect(screen.getAllByText("deleted")).toHaveLength(1);
  expect(snapshot.mock.calls.every(([key]) => key.at(-1) === post.uri + 17)).toBe(true);
  act(() => cache.removeQueries({ queryKey: socialPostManagementKey(did, post.uri + 17), exact: true }));
  expect(screen.queryByText("deleted")).toBeNull();
  view.unmount();
  snapshot.mockRestore();
  cache.clear();
});
