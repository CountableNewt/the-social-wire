import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import * as Auth from "@/hooks/useAuth";
import * as BrandAccounts from "@/hooks/useBrandAccounts";
import * as Stored from "@/lib/auth";
import * as Permissions from "@/hooks/useForegroundFeaturePermissions";
import * as Client from "@/lib/blueskyPostManagementClient";
import { SocialPostManagement } from "@/components/Social/SocialPostManagement";
import { SocialPostCard } from "@/components/Social/SocialPostCard";
import { useManagedSocialPost } from "@/hooks/useManagedSocialPost";
import { grantedOAuthSessionFixture } from "./oauthSessionFixture";
const did = "did:plc:owner", oauth = grantedOAuthSessionFixture(did);
const moderation: ModerationOpts = { userDid: did, prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
const restore: (() => void)[] = [];
let activeDid = did;
const authorize = mock(async () => oauth);
function makePost(): AppBskyFeedDefs.PostView {
 return { uri: `at://${did}/app.bsky.feed.post/test`, cid: "bafyreia", author: { did, handle: "owner.test" }, record: { $type: "app.bsky.feed.post", text: "Original Post", createdAt: new Date().toISOString() }, indexedAt: new Date().toISOString(), likeCount: 3, repostCount: 2, replyCount: 1 };
}
beforeEach(() => {
 activeDid = did; authorize.mockReset(); authorize.mockImplementation(async () => oauth);
 for (const [name, value] of Object.entries({ HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement, Element: window.Element, Node: window.Node, MutationObserver: window.MutationObserver, DOMRect: window.DOMRect, getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0), cancelAnimationFrame: clearTimeout })) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, name); Object.defineProperty(globalThis, name, { configurable: true, value });
  restore.push(() => { if (prior) Object.defineProperty(globalThis, name, prior); else Reflect.deleteProperty(globalThis, name); });
 }
 const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did }, getOAuthSession: () => activeDid === did ? oauth : grantedOAuthSessionFixture(activeDid), oauthSessionReloadSeq: 0 } as unknown as ReturnType<typeof Auth.useAuth>);
 const stored = spyOn(Stored, "getStoredOAuthDid").mockImplementation(() => activeDid);
 const permission = spyOn(Permissions, "useForegroundFeaturePermissions").mockReturnValue(authorize);
 restore.push(() => auth.mockRestore(), () => stored.mockRestore(), () => permission.mockRestore());
});
afterEach(() => { cleanup(); restore.splice(0).reverse().forEach(fn => fn()); });
function show(post = makePost(), accountCreatedAt: string | null = new Date(Date.now() - 8 * 86400000).toISOString(), duplicate = false) {
 const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
 cache.setQueryData(["blueskySocial", did, "postManagementProfile"], { did, createdAt: accountCreatedAt ?? undefined });
 function Card({ label }: { label: string }) {
  const current = useManagedSocialPost(post, did);
  return current ? <section aria-label={label}><SocialPostCard item={{ post: current }} moderation={moderation} embedded /><SocialPostManagement post={post} moderation={moderation} className="">{null}</SocialPostManagement></section> : null;
 }
 return render(<QueryClientProvider client={cache}><Card label="First Card" />{duplicate ? <Card label="Second Card" /> : null}</QueryClientProvider>);
}
async function menu() { fireEvent.click(screen.getAllByRole("button", { name: "More Post Actions" })[0]!); await screen.findByRole("menuitem", { name: "Delete Post" }); }
async function deletion() { await menu(); fireEvent.click(screen.getByRole("menuitem", { name: "Delete Post" })); return within(await screen.findByRole("dialog", { name: "Delete Post?" })); }
function deleting(implementation = async () => {}) { const write = spyOn(Client, "deleteBlueskyPost").mockImplementation(implementation); restore.push(() => write.mockRestore()); return write; }
test("nonauthors have no editing or deletion actions", async () => {
 const post = makePost(); post.author = { did: "did:plc:other", handle: "other.test" }; show(post);
 fireEvent.click(screen.getByRole("button", { name: "More Post Actions" })); await screen.findByRole("menu");
 expect(screen.queryByRole("menuitem", { name: "Delete Post" })).toBeNull(); expect(screen.queryByRole("menuitem", { name: "Edit Post" })).toBeNull();
});
test("recent posts from established accounts can be edited", async () => { show(); await menu(); expect(screen.getByRole("menuitem", { name: "Edit Post" }).getAttribute("aria-disabled")).not.toBe("true"); });
for (const reason of ["expired", "edited", "young", "unknown"] as const) test(`editing fails closed for ${reason} eligibility`, async () => {
 const post = makePost(); if (reason === "expired") post.record = { ...post.record, createdAt: new Date(Date.now() - 6 * 60000).toISOString() }; if (reason === "edited") post.record = { ...post.record, updatedAt: new Date().toISOString() };
 show(post, reason === "unknown" ? null : new Date(Date.now() - (reason === "young" ? 1 : 8) * 86400000).toISOString()); await menu(); expect(screen.getByRole("menuitem", { name: "Edit Post" }).getAttribute("aria-disabled")).toBe("true");
});
test("canceling deletion leaves both cards and never writes", async () => {
 const write = deleting(); show(makePost(), null, true); const dialog = await deletion(); fireEvent.click(dialog.getByRole("button", { name: "Cancel" })); await waitFor(() => expect(screen.queryByRole("dialog") === null).toBe(true));
 expect(write).not.toHaveBeenCalled(); expect(authorize).not.toHaveBeenCalled(); expect(screen.getAllByText("Original Post")).toHaveLength(2);
});
test("failed deletion retains content and permits retry", async () => {
 const write = deleting(async () => { throw new Error("Deletion failed"); }); show(); const dialog = await deletion(); fireEvent.click(dialog.getByRole("button", { name: "Delete Post" }));
 await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/retry|try again|Deletion failed/i)); expect(write).toHaveBeenCalledTimes(1); expect(screen.getByText("Original Post")).toBeTruthy(); expect(dialog.getByRole("button", { name: "Delete Post" }).hasAttribute("disabled")).toBe(false);
});
test("successful deletion tombstones every rendered copy", async () => {
 const write = deleting(); show(makePost(), null, true); const dialog = await deletion(); fireEvent.click(dialog.getByRole("button", { name: "Delete Post" }));
 await waitFor(() => expect(screen.queryByText("Original Post") === null).toBe(true)); expect(screen.queryByLabelText("First Card") === null).toBe(true); expect(screen.queryByLabelText("Second Card") === null).toBe(true); expect(write).toHaveBeenCalledTimes(1);
});
test("duplicate delete clicks perform one write", async () => {
 let finish!: () => void; const write = deleting(() => new Promise<void>(resolve => { finish = resolve; })); show(); const dialog = await deletion(); const button = dialog.getByRole("button", { name: "Delete Post" }); fireEvent.click(button); fireEvent.click(button);
 await waitFor(() => expect(write).toHaveBeenCalledTimes(1)); finish(); await waitFor(() => expect(screen.queryByText("Original Post") === null).toBe(true));
});
test("account switching during permission recovery prevents deletion", async () => {
 const write = deleting(); authorize.mockImplementation(async () => { activeDid = "did:plc:other"; return oauth; }); show(); const dialog = await deletion(); fireEvent.click(dialog.getByRole("button", { name: "Delete Post" }));
 await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("account changed")); expect(write).not.toHaveBeenCalled(); expect(screen.getByText("Original Post")).toBeTruthy();
});
test("editing requires engagement acknowledgement and renders original history on success", async () => {
 const post = makePost(); const load = spyOn(Client, "getBlueskyPostForEdit").mockResolvedValue({ cid: post.cid, record: post.record } as Awaited<ReturnType<typeof Client.getBlueskyPostForEdit>>);
 const edit = spyOn(Client, "editBlueskyPost").mockResolvedValue({ cid: "new-cid", record: { ...post.record, text: "Corrected Post", originalText: "Original Post", updatedAt: new Date().toISOString() } } as Awaited<ReturnType<typeof Client.editBlueskyPost>>);
 restore.push(() => load.mockRestore(), () => edit.mockRestore()); show(post, undefined, true); await menu(); fireEvent.click(screen.getByRole("menuitem", { name: "Edit Post" }));
 const dialog = within(await screen.findByRole("dialog", { name: "Edit Post" })); const input = await dialog.findByRole("textbox", { name: "Post Text" }); fireEvent.change(input, { target: { value: "Corrected Post" } });
 expect(dialog.getByRole("button", { name: "Save Edit" }).hasAttribute("disabled")).toBe(true); expect(dialog.getByText(/resets its likes, reposts, and reply associations/)).toBeTruthy();
 fireEvent.click(dialog.getByRole("checkbox")); fireEvent.change(input, { target: { value: "Corrected Post Again" } }); expect((dialog.getByRole("checkbox") as HTMLInputElement).checked).toBe(false); expect(dialog.getByRole("button", { name: "Save Edit" }).hasAttribute("disabled")).toBe(true);
 fireEvent.click(dialog.getByRole("checkbox")); fireEvent.click(dialog.getByRole("button", { name: "Save Edit" })); await waitFor(() => expect(screen.queryAllByText("Corrected Post").length).toBe(2)); expect(edit).toHaveBeenCalledTimes(1); expect(screen.getAllByText("Edited · View Original Text")).toHaveLength(2); expect(screen.getAllByText("Original Post").every(item => item.closest("details"))).toBe(true);
});

test("deletes and edits posts authored by a linked delegated account using its session", async () => {
 const brandDid = "did:plc:brand";
 const brandOAuth = grantedOAuthSessionFixture(brandDid);
 const brandPost: AppBskyFeedDefs.PostView = {
  uri: `at://${brandDid}/app.bsky.feed.post/delegated`,
  cid: "bafybrand",
  author: { did: brandDid, handle: "brand.test" },
  record: { $type: "app.bsky.feed.post", text: "Delegated Original", createdAt: new Date().toISOString() },
  indexedAt: new Date().toISOString(),
  likeCount: 1,
  repostCount: 0,
  replyCount: 0,
 };
 const listSpy = spyOn(BrandAccounts, "useBrandAccounts").mockReturnValue([brandDid]);
 const sessionSpy = spyOn(BrandAccounts, "useBrandAccountSession").mockReturnValue({
  session: brandOAuth,
  error: undefined,
  retry: () => {},
  assertCurrentActor: () => {},
  generation: 0,
 });
 const loadSpy = spyOn(Client, "getBlueskyPostForEdit").mockResolvedValue({
  uri: brandPost.uri,
  cid: brandPost.cid,
  record: brandPost.record as Awaited<ReturnType<typeof Client.getBlueskyPostForEdit>>["record"],
 });
 const editSpy = spyOn(Client, "editBlueskyPost").mockResolvedValue({
  uri: brandPost.uri,
  cid: "bafybrand-edited",
  record: { ...brandPost.record, text: "Delegated Edited", originalText: "Delegated Original", updatedAt: new Date().toISOString() } as Awaited<ReturnType<typeof Client.editBlueskyPost>>["record"],
 });
 const deleteSpy = deleting();
 restore.push(
  () => listSpy.mockRestore(),
  () => sessionSpy.mockRestore(),
  () => loadSpy.mockRestore(),
  () => editSpy.mockRestore(),
 );

 const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
 cache.setQueryData(["blueskySocial", brandDid, "postManagementProfile"], { did: brandDid, createdAt: new Date(Date.now() - 10 * 86400000).toISOString() });
 function View() {
  const personalCurrent = useManagedSocialPost(brandPost, did);
  const delegatedCurrent = useManagedSocialPost(brandPost, brandDid);
  return <>
   {personalCurrent ? <section aria-label="Personal View"><SocialPostCard item={{ post: personalCurrent }} moderation={moderation} embedded /><SocialPostManagement post={brandPost} moderation={moderation} className="">{null}</SocialPostManagement></section> : null}
   {delegatedCurrent ? <section aria-label="Delegated View"><SocialPostCard item={{ post: delegatedCurrent }} moderation={{ ...moderation, userDid: brandDid }} embedded /></section> : null}
  </>;
 }
 render(<QueryClientProvider client={cache}><View /></QueryClientProvider>);

 // Edit delegated post from the personal view
 await menu();
 fireEvent.click(screen.getByRole("menuitem", { name: "Edit Post" }));
 const editDialog = within(await screen.findByRole("dialog", { name: "Edit Post" }));
 const input = await editDialog.findByRole("textbox", { name: "Post Text" });
 fireEvent.change(input, { target: { value: "Delegated Edited" } });
 fireEvent.click(editDialog.getByRole("checkbox"));
 fireEvent.click(editDialog.getByRole("button", { name: "Save Edit" }));
 await waitFor(() => expect(screen.queryAllByText("Delegated Edited").length).toBe(2));
 expect(loadSpy).toHaveBeenCalledWith(expect.objectContaining({ session: brandOAuth, uri: brandPost.uri }));
 expect(editSpy).toHaveBeenCalledWith(expect.objectContaining({ session: brandOAuth, uri: brandPost.uri, text: "Delegated Edited" }));
 expect(authorize).toHaveBeenCalledWith("posting", ["repo:app.bsky.feed.post?action=create", "repo:app.bsky.feed.post?action=delete"], brandOAuth);

 // Delete delegated post and confirm both personal and delegated views tombstone
 const deleteDialog = await deletion();
 fireEvent.click(deleteDialog.getByRole("button", { name: "Delete Post" }));
 await waitFor(() => expect(screen.queryByLabelText("Personal View") === null).toBe(true));
 expect(screen.queryByLabelText("Delegated View") === null).toBe(true);
 expect(deleteSpy).toHaveBeenCalledWith(expect.objectContaining({ session: brandOAuth, uri: brandPost.uri }));
});
