import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { applyViewerState, rememberViewerState, viewerStateChange } from "@/lib/socialViewerStateCache";

const did = "did:plc:viewer", peer = "did:plc:peer";
const rootUri = `at://${peer}/app.bsky.feed.post/root`;
class CidLike { constructor(readonly did: string, readonly handle: string) {} }
const post = (uri: string, author: string, root?: string) => ({
  uri, author: { did: author, handle: `${author.at(-1)}.test`, viewer: { following: "kept" } },
  record: { text: uri, ...(root ? { reply: { root: { uri: root } } } : {}) },
});

test("account changes reach nested authors and keep unrelated references", () => {
  const other = post("at://did:plc:other/app.bsky.feed.post/one", "did:plc:other");
  const blob = new CidLike(peer, "not-an-account");
  const data = { pages: [{ feed: [{ post: other }, { post: other, reply: { parent: post(rootUri, peer) }, blob }] }] };
  const next = applyViewerState(data, { did: peer, viewer: { muted: true } });
  expect(next.pages[0]!.feed[1]!.reply!.parent.author.viewer).toEqual({ following: "kept", muted: true } as never);
  expect(next.pages[0]!.feed[0]).toBe(data.pages[0]!.feed[0]!);
  expect(next.pages[0]!.feed[1]!.blob).toBe(blob);
  expect(applyViewerState(data, { did: "did:plc:nobody", viewer: { muted: true } })).toBe(data);
});

test("thread changes reach the root and its replies only", () => {
  const rows = [post(rootUri, peer), post("at://did:plc:a/app.bsky.feed.post/reply", "did:plc:a", rootUri), post("at://did:plc:b/app.bsky.feed.post/x", "did:plc:b")];
  const next = applyViewerState(rows, { rootUri, viewer: { threadMuted: true } }) as { viewer?: { threadMuted?: boolean } }[];
  expect(next.map(row => row.viewer?.threadMuted)).toEqual([true, true, undefined]);
});

test("only this viewer's queries change, and patched data keeps its age", () => {
  const cache = new QueryClient();
  const profile = { did: peer, handle: "peer.test" };
  const mine = ["blueskySocial", did, "profile"], brand = ["brandAccounts", "did:plc:owner", did, 1, "posts"], theirs = ["blueskySocial", "did:plc:another", "profile"];
  for (const key of [mine, brand, theirs]) cache.setQueryData(key, profile, { updatedAt: 1000 });
  const blockingUri = `at://${did}/app.bsky.graph.block/one`;
  rememberViewerState(cache, did, viewerStateChange({ kind: "blockAccount", did: peer }, blockingUri)!);
  for (const key of [mine, brand]) expect(cache.getQueryData<unknown>(key)).toEqual({ ...profile, viewer: { blocking: blockingUri } });
  expect(cache.getQueryData<unknown>(theirs)).toBe(profile);
  expect(cache.getQueryState(mine)!.dataUpdatedAt).toBe(1000);
  rememberViewerState(cache, did, viewerStateChange({ kind: "unblockAccount", did: peer })!);
  expect(cache.getQueryData<{ viewer: { blocking?: string } }>(mine)!.viewer.blocking).toBeUndefined();
  cache.clear();
});
