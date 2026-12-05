import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as Posts from "@/lib/blueskyPostClient";
import * as Permissions from "@/hooks/useForegroundFeaturePermissions";
import { rememberSocialPostChange } from "@/lib/socialPostManagementCache";
import { useBlueskyPostEngagement } from "@/hooks/useBlueskyPostEngagement";
import { useBlueskyPostThread } from "@/hooks/useBlueskyPostThread";
const alice = "did:plc:alice";
const bob = "did:plc:bob";
const post = { uri: `at://${bob}/app.bsky.feed.post/one`, cid: "cid", likeCount: 4, repostCount: 2, viewer: {} } as AppBskyFeedDefs.PostView;
const moderation = (did: string) => ({ userDid: did, prefs: { labelers: [] } } as unknown as ModerationOpts);
let viewer: string;
let oauth: string;
let client: QueryClient;
const restores: (() => void)[] = [];
function Wrapper({ children }: { children: ReactNode }) { return <QueryClientProvider client={client}>{children}</QueryClientProvider>; }
beforeEach(() => {
  viewer = alice; oauth = alice;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  const actors = new Map<string, OAuthSession>();
  const getActor = () => {
    if (!actors.has(oauth)) actors.set(oauth, { did: oauth, getTokenInfo: async () => ({ scope: "atproto repo:app.bsky.feed.like?action=create&action=delete repo:app.bsky.feed.repost?action=create&action=delete" }) } as unknown as OAuthSession);
    return actors.get(oauth)!;
  };
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did: viewer }, getOAuthSession: getActor, oauthSessionReloadSeq: 0 } as ReturnType<typeof Auth.useAuth>));
  restores.push(() => auth.mockRestore());
});
afterEach(() => { cleanup(); client.clear(); restores.splice(0).forEach(restore => restore()); });
describe("post action hooks", () => {
  for (const kind of ["like", "repost"] as const) for (const outcome of ["success", "failure"] as const) {
    it(`ignores a late ${kind} ${outcome} after editing replaces the post CID`, async () => {
      let resolve!: (uri: string) => void;
      let reject!: (error: Error) => void;
      const write = spyOn(Posts, "setBlueskyPostEngagement").mockImplementation(() => new Promise((done, fail) => { resolve = done; reject = fail; }));
      const invalidate = spyOn(client, "invalidateQueries");
      restores.push(() => write.mockRestore(), () => invalidate.mockRestore());
      const owned = { ...post, uri: `at://${alice}/app.bsky.feed.post/one`, author: { did: alice, handle: "alice.test" } };
      const edited = { ...owned, cid: "edited-cid", likeCount: 0, repostCount: 0, viewer: {} };
      const { result, rerender } = renderHook(view => useBlueskyPostEngagement(view, moderation(alice)), { initialProps: owned, wrapper: Wrapper });
      act(() => kind === "like" ? result.current.toggleLike() : result.current.toggleRepost());
      await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      act(() => { rememberSocialPostChange(client, alice, owned.uri, { deleted: false, post: edited }); rerender(edited); });
      expect(result.current.engagement).toMatchObject({ like: undefined, repost: undefined, likeCount: 0, repostCount: 0 });
      expect(result.current.isPending).toBe(false);
      await act(async () => { if (outcome === "success") resolve(`at://${alice}/app.bsky.feed.${kind}/old-cid`); else reject(new Error("Old write failed")); });
      expect(result.current.engagement).toMatchObject({ like: undefined, repost: undefined, likeCount: 0, repostCount: 0 });
      expect(result.current.error).toBeNull();
      expect(client.getQueryData<unknown>(["blueskySocial", alice, "engagement", 0, owned.cid, owned.uri])).toEqual({});
      expect(invalidate).not.toHaveBeenCalled();
    });
  }
  for (const change of ["edit", "delete"] as const) {
    it(`does not send old-CID engagement after a ${change} during permission recovery`, async () => {
      let allow!: () => void;
      const permission = spyOn(Permissions, "useForegroundFeaturePermissions").mockReturnValue(async () => { await new Promise<void>(resolve => { allow = resolve; }); return Auth.useAuth().getOAuthSession()!; });
      const write = spyOn(Posts, "setBlueskyPostEngagement").mockResolvedValue(`at://${alice}/app.bsky.feed.like/old`);
      restores.push(() => permission.mockRestore(), () => write.mockRestore());
      const owned = { ...post, uri: `at://${alice}/app.bsky.feed.post/one`, author: { did: alice, handle: "alice.test" } };
      const { result } = renderHook(() => useBlueskyPostEngagement(owned, moderation(alice)), { wrapper: Wrapper });
      act(() => result.current.toggleLike());
      await waitFor(() => expect(allow).toBeDefined());
      act(() => rememberSocialPostChange(client, alice, owned.uri, change === "delete" ? { deleted: true } : { deleted: false, post: { ...owned, cid: "edited" } }));
      await act(async () => allow());
      expect(write).not.toHaveBeenCalled();
      expect(client.getQueryData<unknown>(["blueskySocial", alice, "engagement", 0, owned.cid, owned.uri])).toEqual({});
      expect(result.current.error).toBeNull();
    });
  }
  it("uses a fresh engagement state when another client changes the source CID", async () => {
    let finishOld!: (uri: string) => void;
    const write = spyOn(Posts, "setBlueskyPostEngagement").mockImplementationOnce(() => new Promise(done => { finishOld = done; })).mockResolvedValue(`at://${alice}/app.bsky.feed.like/new`);
    restores.push(() => write.mockRestore());
    const { result, rerender } = renderHook(view => useBlueskyPostEngagement(view, moderation(alice)), { initialProps: post, wrapper: Wrapper });
    act(() => result.current.toggleLike());
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    rerender({ ...post, cid: "external-edit", likeCount: 0, repostCount: 0 });
    expect(result.current.engagement).toMatchObject({ likeCount: 0, like: undefined });
    expect(result.current.isPending).toBe(false);
    act(() => result.current.toggleLike());
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls[1]![0].cid).toBe("external-edit");
    await waitFor(() => expect(result.current.engagement.like).toBe(`at://${alice}/app.bsky.feed.like/new`));
    await act(async () => finishOld(`at://${alice}/app.bsky.feed.like/old`));
    expect(result.current.engagement.like).toBe(`at://${alice}/app.bsky.feed.like/new`);
  });
  it("waits for thread moderation and rejects mismatched OAuth before fetching", async () => {
    const read = spyOn(Posts, "getBlueskyPostThread").mockResolvedValue({ thread: { $type: "app.bsky.feed.defs#notFoundPost", uri: post.uri, notFound: true } }); restores.push(() => read.mockRestore());
    const { result, rerender } = renderHook(({ safety }) => useBlueskyPostThread(post.uri, safety), { initialProps: { safety: undefined as ModerationOpts | undefined }, wrapper: Wrapper });
    expect(read).not.toHaveBeenCalled(); oauth = bob;
    rerender({ safety: moderation(alice) });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(read).not.toHaveBeenCalled();
  });
  it("optimistically likes, stores the real interaction URI, and unlikes using that URI", async () => {
    let resolve!: (uri: string | undefined) => void;
    const write = spyOn(Posts, "setBlueskyPostEngagement").mockImplementation(() => new Promise(done => { resolve = done; })); restores.push(() => write.mockRestore());
    const invalidate = spyOn(client, "invalidateQueries"); restores.push(() => invalidate.mockRestore());
    const { result } = renderHook(() => useBlueskyPostEngagement(post, moderation(alice)), { wrapper: Wrapper });
    act(() => { result.current.toggleLike(); result.current.toggleLike(); });
    await waitFor(() => expect(result.current.engagement.likeCount).toBe(5));
    expect(write).toHaveBeenCalledTimes(1);
    const interaction = `at://${alice}/app.bsky.feed.like/actual`;
    await act(async () => { resolve(interaction); });
    await waitFor(() => expect(result.current.engagement.like).toBe(interaction));
    await waitFor(() => expect(result.current.isPending).toBe(false));
    act(() => result.current.toggleLike());
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls[1]![0].existingUri).toBe(interaction);
    await act(async () => resolve(undefined));
    await waitFor(() => expect(result.current.engagement.likeCount).toBe(4));
    expect(result.current.engagement.like).toBeUndefined();
    expect(invalidate).toHaveBeenCalled();
  });
  it("reconciles a pending like with refreshed counts and resumes following App View", async () => {
    const interaction = `at://${alice}/app.bsky.feed.like/actual`;
    let resolve!: (uri: string) => void;
    const write = spyOn(Posts, "setBlueskyPostEngagement").mockImplementation(() => new Promise(done => { resolve = done; }));
    restores.push(() => write.mockRestore());
    const { result, rerender } = renderHook(view => useBlueskyPostEngagement(view, moderation(alice)), { initialProps: post, wrapper: Wrapper });

    act(() => result.current.toggleLike());
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    rerender({ ...post, likeCount: 10 });
    expect(result.current.engagement.likeCount).toBe(11);
    rerender({ ...post, likeCount: 11, viewer: { like: interaction } });
    expect(result.current.engagement.likeCount).toBe(11);

    await act(async () => resolve(interaction));
    await waitFor(() => expect(result.current.isPending).toBe(false));
    rerender({ ...post, likeCount: 12 });
    expect(result.current.engagement).toMatchObject({ likeCount: 12, like: undefined });
  });
  it("rolls back failed reposts and isolates late completion after account cleanup", async () => {
    const write = spyOn(Posts, "setBlueskyPostEngagement").mockRejectedValue(new Error("Scope missing")); restores.push(() => write.mockRestore());
    const { result, rerender } = renderHook(({ safety }) => useBlueskyPostEngagement(post, safety), { initialProps: { safety: moderation(alice) }, wrapper: Wrapper });
    act(() => result.current.toggleRepost());
    await waitFor(() => expect(result.current.error?.message).toBe("Scope missing"));
    expect(result.current.engagement).toMatchObject({ repostCount: 2, repost: undefined });
    let resolve!: (uri: string) => void;
    write.mockImplementation(() => new Promise(done => { resolve = done; }));
    act(() => result.current.toggleLike());
    await waitFor(() => expect(result.current.isPending).toBe(true));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    viewer = bob; oauth = bob;
    act(() => {
      client.removeQueries({ queryKey: ["blueskySocial", alice] });
      rerender({ safety: moderation(bob) });
    });
    await act(async () => {
      resolve(`at://${alice}/app.bsky.feed.like/late`);
      await new Promise(done => setTimeout(done, 10));
    });
    expect(result.current.engagement).toMatchObject({ likeCount: 4, like: undefined });
    expect(result.current.error).toBeNull();
    expect(client.getQueryCache().findAll({ queryKey: ["blueskySocial", alice] })).toHaveLength(0);
  });
});
