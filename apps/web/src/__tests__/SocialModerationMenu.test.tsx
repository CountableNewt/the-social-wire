import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import * as Auth from "@/hooks/useAuth";
import * as Client from "@/lib/socialAccountModerationClient";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { ModeratedAccountsSection } from "@/components/Account/ModeratedAccountsSection";
import { Toaster } from "@/components/shared/Toaster";
import { SocialPostMenu } from "@/components/Social/SocialPostMenu";
import { SocialWithheldProfile } from "@/components/Social/SocialWithheldProfile";
import { toast } from "@/lib/toast";
import { grantedOAuthSessionFixture } from "./oauthSessionFixture";

const did = "did:plc:viewer", peer = "did:plc:peer", oauth = grantedOAuthSessionFixture(did);
const moderation: ModerationOpts = { userDid: did, prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
const rootUri = `at://${peer}/app.bsky.feed.post/root`;
const restore: (() => void)[] = [];
let perform: ReturnType<typeof mock<typeof Client.performSocialModerationAction>>;
let cache: QueryClient;
const signIn = mock(async () => {});

function makePost(author = peer): AppBskyFeedDefs.PostView {
  return { uri: `at://${author}/app.bsky.feed.post/reply`, cid: "bafyreia", author: { did: author, handle: "peer.test" }, indexedAt: "2026-12-24T00:00:00Z",
    record: { $type: "app.bsky.feed.post", text: "Reply", createdAt: "2026-12-24T00:00:00Z", reply: { root: { uri: rootUri, cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku" }, parent: { uri: rootUri, cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku" } } } };
}

beforeEach(() => {
  for (const [name, value] of Object.entries({ HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement, Element: window.Element, Node: window.Node, MutationObserver: window.MutationObserver, DOMRect: window.DOMRect, getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0), cancelAnimationFrame: (id: number) => clearTimeout(id) })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restore.push(() => { if (prior) Object.defineProperty(globalThis, name, prior); else Reflect.deleteProperty(globalThis, name); });
  }
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  signIn.mockClear();
  perform = mock<typeof Client.performSocialModerationAction>(async () => ({}));
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did }, getOAuthSession: () => oauth, oauthSessionReloadSeq: 0, signIn } as unknown as ReturnType<typeof Auth.useAuth>);
  const client = spyOn(Client, "performSocialModerationAction").mockImplementation((...args) => perform(...args));
  restore.push(() => auth.mockRestore(), () => client.mockRestore());
});
afterEach(() => { toast.closeAll(); cleanup(); cache.clear(); restore.splice(0).reverse().forEach(fn => fn()); });

function show(ui: React.ReactNode) { return render(<QueryClientProvider client={cache}>{ui}<Toaster /></QueryClientProvider>); }
async function choose(post: AppBskyFeedDefs.PostView, name: string) {
  show(<SocialPostMenu uri={post.uri} post={post} moderation={moderation} className="" />);
  fireEvent.click(screen.getByRole("button", { name: "More Post Actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

test("muting an account patches loaded posts and offers undo", async () => {
  const key = ["blueskySocial", did, "timeline"];
  cache.setQueryData(key, { pages: [{ feed: [{ post: makePost() }] }] });
  await choose(makePost(), "Mute Account");
  await waitFor(() => expect(perform).toHaveBeenCalledWith(oauth, { kind: "muteAccount", did: peer }));
  await screen.findByText("Account Muted");
  expect(cache.getQueryData<{ pages: { feed: { post: AppBskyFeedDefs.PostView }[] }[] }>(key)!.pages[0]!.feed[0]!.post.author.viewer?.muted).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(perform).toHaveBeenLastCalledWith(oauth, { kind: "unmuteAccount", did: peer }));
});

test("muting a thread from a reply targets the thread root", async () => {
  await choose(makePost(), "Mute Thread");
  await waitFor(() => expect(perform).toHaveBeenCalledWith(oauth, { kind: "muteThread", rootUri }));
});

test("blocking waits for confirmation and keeps the dialog open on failure", async () => {
  perform.mockImplementationOnce(async () => { throw new Error("offline"); });
  await choose(makePost(), "Block Account");
  const dialog = within(await screen.findByRole("dialog", { name: "Block Account?" }));
  expect(perform).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Block Account" }));
  expect((await dialog.findByRole("alert")).textContent).toBe("Please try again.");
  fireEvent.click(dialog.getByRole("button", { name: "Block Account" }));
  await waitFor(() => expect(perform).toHaveBeenCalledTimes(2));
  await screen.findByText("Account Blocked");
});

test("reporting a post sends its strong reference, reason and details", async () => {
  const post = makePost();
  await choose(post, "Report Post");
  const dialog = within(await screen.findByRole("dialog", { name: "Report Post" }));
  fireEvent.change(dialog.getByLabelText("Reason"), { target: { value: "com.atproto.moderation.defs#reasonMisleading" } });
  fireEvent.change(dialog.getByLabelText("Additional Details"), { target: { value: "Impersonation" } });
  fireEvent.click(dialog.getByRole("button", { name: "Send Report" }));
  await waitFor(() => expect(perform).toHaveBeenCalledWith(oauth, { kind: "report", subject: { uri: post.uri, cid: post.cid }, reasonType: "com.atproto.moderation.defs#reasonMisleading", reason: "Impersonation" }));
});

test("own posts offer thread muting but no account actions", async () => {
  const post = makePost(did);
  show(<SocialPostMenu uri={post.uri} post={post} moderation={moderation} className="" />);
  fireEvent.click(screen.getByRole("button", { name: "More Post Actions" }));
  await screen.findByRole("menuitem", { name: "Mute Thread" });
  for (const name of ["Mute Account", "Block Account", "Report Post", "Report Account"]) expect(screen.queryByRole("menuitem", { name })).toBeNull();
});

test("sessions without the mute permission are asked to log in again", async () => {
  perform.mockImplementation(async () => { throw new Error(SCOPE_RECOVERY_MESSAGE); });
  await choose(makePost(), "Mute Account");
  const login = await screen.findByRole("button", { name: "Log In Again", hidden: true });
  expect(screen.getAllByText("Could Not Mute Account").length).toBeGreaterThan(0);
  fireEvent.click(login);
  expect(signIn).toHaveBeenCalledWith(did);
});

test("a withheld profile lets the viewer reverse only their own choice", async () => {
  const blocking = `at://${did}/app.bsky.graph.block/one`;
  const view = show(<SocialWithheldProfile profile={{ did: peer, viewer: { blocking } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Unblock Account" }));
  await waitFor(() => expect(perform).toHaveBeenCalledWith(oauth, { kind: "unblockAccount", did: peer, blockingUri: blocking }));
  view.unmount();
  show(<SocialWithheldProfile profile={{ did: peer, viewer: { blockedBy: true } }} />);
  expect(screen.queryByRole("button", { name: /Unblock|Unmute/ })).toBeNull();
});

test("unmuting from settings removes the account from the list", async () => {
  const load = spyOn(Client, "getModeratedAccounts").mockResolvedValue({ accounts: [{ did: peer, handle: "peer.test", displayName: "Peer", viewer: { muted: true } }] });
  restore.push(() => load.mockRestore());
  show(<ModeratedAccountsSection />);
  fireEvent.click(screen.getByRole("button", { name: "Muted Accounts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Unmute @peer.test" }));
  await waitFor(() => expect(perform).toHaveBeenCalledWith(oauth, { kind: "unmuteAccount", did: peer }));
  await screen.findByText("No Muted Accounts");
});
