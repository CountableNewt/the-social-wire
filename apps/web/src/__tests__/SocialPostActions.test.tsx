import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as auth from "@/hooks/useAuth";
import * as storedAuth from "@/lib/auth";
import * as brandHooks from "@/hooks/useBrandAccounts";
import * as brandProfile from "@/lib/brandAccounts/brandAccountPublicProfile";
import * as catalog from "@/lib/blueskySocialClient";
import * as posts from "@/lib/blueskyPostClient";


import { Toaster } from "@/components/shared/Toaster";
import { SocialPostActions } from "@/components/Social/SocialPostActions";

const restores: (() => void)[] = [];
let cache: QueryClient;
const oauth = { getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }), did: "did:plc:viewer" } as unknown as OAuthSession;
const moderation: ModerationOpts = { userDid: oauth.did, prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
const post: AppBskyFeedDefs.PostView = { uri: "at://did:plc:alice/app.bsky.feed.post/one", cid: "bafyreia", author: { did: "did:plc:alice", handle: "alice.test" }, record: { $type: "app.bsky.feed.post", text: "Hello", createdAt: "2026-10-11T12:00:00Z" }, indexedAt: "2026-10-11T12:00:00Z" };
beforeEach(() => {
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const spies = [spyOn(auth, "useAuth").mockReturnValue({ session: { did: oauth.did }, getOAuthSession: () => oauth } as ReturnType<typeof auth.useAuth>), spyOn(storedAuth, "getStoredOAuthDid").mockReturnValue(oauth.did)];
  restores.push(...spies.map(spy => () => spy.mockRestore()));
  for (const [name, value] of Object.entries({ getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0), cancelAnimationFrame: clearTimeout })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restores.push(() => { if (original) Object.defineProperty(globalThis, name, original); else Reflect.deleteProperty(globalThis, name); });
  }
});
afterEach(() => { cleanup(); cache.clear(); restores.splice(0).reverse().forEach(restore => restore()); });

const brand = { did: "did:plc:brand" } as unknown as OAuthSession;
function setup(linked: boolean, changed = false) {
  const write = spyOn(posts, "setBlueskyPostEngagement").mockResolvedValue(undefined);
  const spies = [
    write,
    spyOn(brandHooks, "useBrandAccounts").mockReturnValue(linked ? [brand.did] : []),
    spyOn(brandHooks, "useBrandAccountSession").mockReturnValue({ session: brand, error: undefined, retry: () => {}, assertCurrentActor: () => {}, generation: 0 }),
    spyOn(brandProfile, "getBrandAccountPublicProfile").mockImplementation(async did => ({ did, handle: "account.test" })),
    spyOn(catalog, "getBlueskySocialCatalog").mockResolvedValue({ feeds: [], moderation: { ...moderation, userDid: brand.did } }),
    spyOn(posts, "getBlueskyPostThread").mockResolvedValue({ thread: { $type: "app.bsky.feed.defs#threadViewPost",
      post: { ...post, cid: changed ? "changed" : post.cid, viewer: { like: "at://did:plc:brand/app.bsky.feed.like/one" } } } }),
  ];
  restores.push(...spies.map(spy => () => spy.mockRestore()));
  render(<QueryClientProvider client={cache}><Toaster /><SocialPostActions post={post} moderation={moderation} /></QueryClientProvider>);
  return write;
}

it("preserves native right-click without linked accounts", () => {
  setup(false);
  expect(fireEvent.contextMenu(screen.getByRole("button", { name: "Like (0)" }))).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("uses only the selected delegate's like record after confirmation", async () => {
  const write = setup(true);
  const like = screen.getByRole("button", { name: "Like (0)" });
  fireEvent.contextMenu(like.querySelector("svg")!);
  fireEvent.change(await screen.findByLabelText("Act As"), { target: { value: brand.did } });
  const undo = await screen.findByRole("button", { name: "Unlike" });
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(undo);
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(write.mock.calls[0][0]).toMatchObject({ session: brand, kind: "like", existingUri: "at://did:plc:brand/app.bsky.feed.like/one" });
  expect(like.getAttribute("aria-pressed")).toBe("false");
});

it("blocks delegated writes when the target has changed", async () => {
  const write = setup(true, true);
  fireEvent.contextMenu(screen.getByRole("button", { name: "Repost (0)" }));
  fireEvent.change(await screen.findByLabelText("Act As"), { target: { value: brand.did } });
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Repost" }).hasAttribute("disabled")).toBe(true);
  expect(write).not.toHaveBeenCalled();
});

it("offers the account picker on reply and cancels without acting", async () => {
  const write = setup(true);
  fireEvent.contextMenu(screen.getByRole("button", { name: "Reply (0)" }));
  expect(await screen.findByLabelText("Act As")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(write).not.toHaveBeenCalled();
});

it("reports a failed like, restores the button and clears the error on retry", async () => {
  const write = setup(false);
  write.mockRejectedValueOnce(new Error("offline"));
  const like = screen.getByRole("button", { name: "Like (0)" });
  fireEvent.click(like);
  expect((await screen.findByRole("alert")).textContent).toContain("Could Not Update Like");
  expect(like.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(like);
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByRole("alert") === null).toBe(true));
});
