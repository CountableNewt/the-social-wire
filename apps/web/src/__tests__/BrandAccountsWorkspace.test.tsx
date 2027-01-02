import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/shared/Toaster";
import * as Drafts from "@/lib/composerDraftStorage";
import * as OAuth from "@/lib/auth";
import * as Compose from "@/lib/blueskyComposeClient";
import * as Posts from "@/lib/blueskyPostClient";
import * as Catalog from "@/lib/blueskySocialClient";
import * as Auth from "@/hooks/useAuth";
import * as Navigation from "next/navigation";
import * as Mobile from "@/hooks/use-mobile";
import * as Accounts from "@/hooks/useBrandAccounts";
import * as Suggestions from "@/hooks/useLoginHandleSuggestions";
import * as Sessions from "@/lib/brandAccounts/brandAccountSessions";
import * as Social from "@/components/BrandAccounts/useBrandAccountSocial";
import * as Discovery from "@/lib/blueskySocialDiscoveryClient";
import * as PublicProfile from "@/lib/brandAccounts/brandAccountPublicProfile";
import * as Editing from "@/lib/profileEditing";
import { getAtprotoNetwork } from "@/lib/atprotoNetwork";
import { BrandAccountViewer } from "@/components/BrandAccounts/BrandAccountViewer";
import BrandAccountsPage from "@/app/brand-accounts/page";
import BrandAccountsLayout from "@/app/brand-accounts/layout";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { OAuthSession } from "@atproto/oauth-client-browser";

const owner = "did:plc:owner", brand = "did:plc:brand";
const cid = "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
const post = { uri: `at://${brand}/app.bsky.feed.post/post`, cid, author: { did: brand, handle: "brand.test", displayName: "Brand", labels: [] }, record: { $type: "app.bsky.feed.post", text: "Brand Post Content", createdAt: "2026-10-11T12:00:00Z" }, indexedAt: "2026-10-11T12:00:00Z", replyCount: 0, repostCount: 0, likeCount: 0 };
let client: QueryClient;
let state: ReturnType<typeof Social.useBrandAccountSocial>;
const restores: (() => void)[] = [];
beforeEach(() => {
  const suggestions = spyOn(Suggestions, "useLoginHandleSuggestions").mockReturnValue({ data: [], isFetching: false } as unknown as ReturnType<typeof Suggestions.useLoginHandleSuggestions>); restores.push(() => suggestions.mockRestore());
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  for (const [name, value] of Object.entries({ HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, MutationObserver: window.MutationObserver, DOMRect: window.DOMRect, getComputedStyle: window.getComputedStyle.bind(window), HTMLInputElement: window.HTMLInputElement, requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0), cancelAnimationFrame: clearTimeout })) { const previous = Object.getOwnPropertyDescriptor(globalThis, name); Object.defineProperty(globalThis, name, { configurable: true, value }); restores.push(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); }); }
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: owner }, isLoading: false } as ReturnType<typeof Auth.useAuth>); restores.push(() => auth.mockRestore());
  const mobile = spyOn(Mobile, "useIsMobile").mockReturnValue(false); restores.push(() => mobile.mockRestore());
  const publicProfile = spyOn(PublicProfile, "getBrandAccountPublicProfile").mockResolvedValue({ did: brand, handle: "brand.test", displayName: "Brand" }); restores.push(() => publicProfile.mockRestore());
  const list = spyOn(Accounts, "useBrandAccounts").mockReturnValue([brand]); restores.push(() => list.mockRestore());
  state = { key: ["brandAccounts", owner, brand, 0], connection: { session: { getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES, aud: "https://pds.brand.test" }), did: brand } as unknown as OAuthSession, assertCurrentActor: () => {}, retry: mock(() => {}), generation: 0 }, moderation: { userDid: brand, prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } }, profile: { data: { did: brand, handle: "brand.test", displayName: "Brand", avatar: "https://cdn.example/avatar.jpg", banner: "https://cdn.example/banner.jpg" } }, catalog: {}, posts: { data: { pages: [{ feed: [{ post }] }] }, isPending: false }, notifications: { data: { pages: [{ notifications: [{ uri: "at://did:plc:customer/app.bsky.feed.post/reply", cid, reason: "reply", isRead: false, indexedAt: "2026-10-11T12:01:00Z", author: { did: "did:plc:customer", handle: "customer.test", labels: [] }, record: { $type: "app.bsky.feed.post", text: "Customer Reply", createdAt: "2026-10-11T12:01:00Z", reply: { parent: { uri: post.uri, cid }, root: { uri: post.uri, cid } } } }], posts: [post, { ...post, uri: "at://did:plc:customer/app.bsky.feed.post/reply", author: { did: "did:plc:customer", handle: "customer.test" }, record: { $type: "app.bsky.feed.post", text: "Customer Reply", createdAt: "2026-10-11T12:01:00Z", reply: { parent: { uri: post.uri, cid }, root: { uri: post.uri, cid } } } }] }] }, isPending: false }, unread: { data: 1 }, thread: {}, mutation: { isPending: false, mutateAsync: mock(async () => {}) }, interactions: {}, refresh: mock(async () => {}) } as unknown as ReturnType<typeof Social.useBrandAccountSocial>;
  const social = spyOn(Social, "useBrandAccountSocial").mockImplementation(() => state); restores.push(() => social.mockRestore());
});
afterEach(() => { cleanup(); client.clear(); restores.splice(0).reverse().forEach(restore => restore()); });
async function mount(children = <BrandAccountViewer ownerDid={owner} brandDid={brand} />) { await act(async () => { render(<QueryClientProvider client={client}><Toaster /><SidebarProvider>{children}</SidebarProvider></QueryClientProvider>); }); }

test("renews a linked account before its existing session reports an error", async () => {
  const link = spyOn(Sessions, "linkBrandAccount").mockResolvedValue();
  restores.push(() => link.mockRestore());
  await mount();
  fireEvent.click(screen.getByRole("button", { name: "Reauthorize Account" }));
  expect(link).toHaveBeenCalledWith(owner, brand);
});

test("announces button failures as notifications and keeps connection errors inline", async () => {
  const link = spyOn(Sessions, "linkBrandAccount").mockRejectedValue(new Error("Popup Blocked"));
  restores.push(() => link.mockRestore());
  state.mutation.mutateAsync = mock(async () => { throw new Error("Like Rejected"); }) as unknown as typeof state.mutation.mutateAsync;
  await mount();
  fireEvent.click(screen.getByRole("button", { name: "Like as Delegated Account" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Like Rejected");
  fireEvent.click(screen.getByRole("button", { name: "Reauthorize Account" }));
  await waitFor(() => expect(screen.getAllByRole("alert").some(alert => alert.textContent?.includes("Popup Blocked"))).toBe(true));
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(screen.getByRole("button", { name: "Reauthorize Account" })).toHaveProperty("disabled", false);
});

test("shows the selected brand identity, immediate reply context and actor-specific engagement", async () => {
  await mount();
  expect(screen.getByText(/Acting as @brand.test/)).toBeTruthy();
  expect(screen.getByText("Customer Reply")).toBeTruthy(); expect(screen.getByText("Brand Post Content")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reply as Delegated Account" }).classList.contains("hover:bg-blue-500/15")).toBe(true);
  expect(screen.getByRole("button", { name: "Repost as Delegated Account" }).classList.contains("hover:bg-green-500/15")).toBe(true);
  expect(screen.getByRole("button", { name: "Like as Delegated Account" }).classList.contains("hover:bg-pink-500/15")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Like as Delegated Account" }));
  await waitFor(() => expect(state.mutation.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ kind: "like", post: expect.objectContaining({ uri: "at://did:plc:customer/app.bsky.feed.post/reply" }) })));
  fireEvent.click(screen.getByRole("button", { name: "Mark Notifications Read" }));
  expect(state.mutation.mutateAsync).toHaveBeenCalledWith({ kind: "seen" });
});
test("reply defaults to the recipient and can publish from another linked or personal account", async () => {
  const load = spyOn(Drafts, "loadComposerDraft").mockResolvedValue(undefined);
  const save = spyOn(Drafts, "saveComposerDraft").mockResolvedValue(undefined);
  restores.push(() => load.mockRestore(), () => save.mockRestore());
  const other = "did:plc:other";
  const personal = { getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }), did: owner } as unknown as OAuthSession;
  const stored = spyOn(OAuth, "getStoredOAuthDid").mockReturnValue(owner);
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: owner }, getOAuthSession: () => personal } as ReturnType<typeof Auth.useAuth>);
  const linked = spyOn(Accounts, "useBrandAccounts").mockReturnValue([brand, other]);
  const connection = spyOn(Accounts, "useBrandAccountSession").mockImplementation((_owner, did) => ({
    session: { getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }), did } as OAuthSession, error: undefined, assertCurrentActor: () => {}, retry: () => {}, generation: 0,
  }));
  const catalog = spyOn(Catalog, "getBlueskySocialCatalog").mockImplementation(async session => ({ feeds: [], moderation: { ...state.moderation!, userDid: session.did } }));
  const profiles = spyOn(PublicProfile, "getBrandAccountPublicProfile").mockImplementation(async did => ({
    did, handle: did === owner ? "personal.test" : did === other ? "other.test" : "brand.test",
  }));
  const target = state.notifications.data!.pages[0].posts[1];
  const thread = spyOn(Posts, "getBlueskyPostThread").mockResolvedValue({ thread: { $type: "app.bsky.feed.defs#threadViewPost", post: target } });
  const publish = spyOn(Compose, "createBlueskyPost").mockResolvedValue({ uri: target.uri, cid });
  for (const spy of [stored, auth, linked, connection, catalog, profiles, thread, publish]) restores.push(() => spy.mockRestore());

  await mount();
  fireEvent.click(screen.getByRole("button", { name: "Reply as Delegated Account" }));
  const picker = await screen.findByRole("combobox", { name: "Reply As" }) as HTMLSelectElement;
  expect(picker.value).toBe(brand);
  await screen.findByRole("option", { name: /@brand.test/ });
  expect(screen.getByRole("dialog").textContent).not.toContain("did:plc:");
  await waitFor(() => expect(picker.disabled).toBe(false));
  fireEvent.change(await screen.findByRole("textbox", { name: "Reply Text" }), { target: { value: "A reply" } });

  fireEvent.change(picker, { target: { value: other } });
  expect((await screen.findByRole("textbox", { name: "Reply Text" }) as HTMLTextAreaElement).value).toBe("A reply");
  fireEvent.change(screen.getByRole("combobox", { name: "Reply As" }), { target: { value: owner } });
  expect((await screen.findByRole("textbox", { name: "Reply Text" }) as HTMLTextAreaElement).value).toBe("A reply");
  fireEvent.click(screen.getByRole("button", { name: "Post Reply" }));
  await waitFor(() => expect(publish).toHaveBeenCalledWith(expect.objectContaining({
    session: personal, text: "A reply", replyTo: target,
  })));
  expect(thread).toHaveBeenCalledWith(expect.objectContaining({ session: personal, uri: target.uri, depth: 0, parentHeight: 0 }));
  await waitFor(() => expect(screen.queryByRole("dialog") === null).toBe(true));
  expect(state.mutation.mutateAsync).not.toHaveBeenCalled();
});
test("opens posts inline in the brand workspace and returns with Back", async () => {
  state = { ...state, thread: { data: { thread: { $type: "app.bsky.feed.defs#threadViewPost", post, replies: [] } } } as unknown as typeof state.thread };
  await mount(); fireEvent.click(screen.getByText("Customer Reply"));
  expect(screen.getByText("Post Conversation")).toBeTruthy(); expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByText("Customer Reply")).toBeTruthy(); expect(screen.queryByText("Post Conversation")).toBeNull();
});
test("mention suggestions use the brand session and insert its selected handle", async () => {
  const people = spyOn(Discovery, "getSocialExplorePage").mockResolvedValue({ posts: [], actors: [{ did: "did:plc:person", handle: "person.test", displayName: "Person", labels: [] }] }); restores.push(() => people.mockRestore());
  await mount(); fireEvent.click(screen.getByRole("button", { name: "Compose Post" }));
  const input = screen.getByRole("textbox", { name: "Delegated Post Text" });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Hello @person", selectionStart: 13 } });
  const option = await screen.findByRole("option", { name: /@person\.test$/ });
  expect(people).toHaveBeenCalledWith(expect.objectContaining({ session: state.connection.session, moderation: expect.objectContaining({ userDid: brand }), kind: "typeahead", query: "person" }));
  fireEvent.click(option); expect((input as HTMLTextAreaElement).value).toBe("Hello @person.test ");
});
test("callback failures give a recovery action without rendering untrusted URL messages", async () => {
  const params = spyOn(Navigation, "useSearchParams").mockReturnValue(new URLSearchParams("error=callback_failed&message=untrusted-payload") as unknown as ReturnType<typeof Navigation.useSearchParams>); restores.push(() => params.mockRestore());
  await mount(<BrandAccountsPage />);
  expect(screen.getByRole("heading", { name: "Delegated Accounts" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Delegated Account Authorization Failed");
  expect(screen.queryByText(/untrusted-payload/)).toBeNull();
  expect(screen.getByRole("button", { name: "Link Account" })).toBeTruthy();
});
test("callback failures display same-origin stored callback detail once", async () => {
  const { saveBrandLinkCallbackError, consumeBrandLinkCallbackError } = await import("@/lib/brandAccounts/brandAccountStorage");
  saveBrandLinkCallbackError("OAuthCallbackError: Unknown authorization session");
  const params = spyOn(Navigation, "useSearchParams").mockReturnValue(new URLSearchParams("error=callback_failed&message=untrusted-payload") as unknown as ReturnType<typeof Navigation.useSearchParams>); restores.push(() => params.mockRestore());
  await mount(<BrandAccountsPage />);
  expect(screen.getByRole("alert").textContent).toContain("Unknown authorization session");
  expect(screen.queryByText(/untrusted-payload/)).toBeNull();
  expect(consumeBrandLinkCallbackError()).toBeUndefined();
});
test("unlinks only after confirmation and removes the actor viewer before revocation", async () => {
  const unlink = spyOn(Sessions, "unlinkBrandAccount").mockImplementation(async () => { expect(screen.queryByText(/Acting as @brand.test/)).toBeNull(); }); restores.push(() => unlink.mockRestore());
  await mount(<BrandAccountsPage />);
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`Select Delegated Account:.*${brand}`) })); expect(screen.getByText(/Acting as @brand.test/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Unlink Account" })); expect(unlink).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm Unlink" }));
  await waitFor(() => expect(unlink).toHaveBeenCalledWith(owner, brand));
});
test("does not expose the brand route to a signed-out owner", async () => {
  spyOn(Auth, "useAuth").mockReturnValue({ session: null, isLoading: false } as ReturnType<typeof Auth.useAuth>);
  const replace = mock<(path: string) => void>(() => {}); const router = spyOn(Navigation, "useRouter").mockReturnValue({ replace } as unknown as ReturnType<typeof Navigation.useRouter>); restores.push(() => router.mockRestore());
  render(<BrandAccountsLayout><BrandAccountsPage /></BrandAccountsLayout>);
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
  expect(screen.queryByText("Delegated Accounts")).toBeNull();
});

test("selects a suggested brand handle before authorizing the linked account", async () => {
  spyOn(Suggestions, "useLoginHandleSuggestions").mockReturnValue({ data: [{ did: brand, handle: "brand.test", displayName: "Brand" }], isFetching: false } as unknown as ReturnType<typeof Suggestions.useLoginHandleSuggestions>);
  const link = spyOn(Sessions, "linkBrandAccount").mockResolvedValue(undefined); restores.push(() => link.mockRestore());
  await mount(<BrandAccountsPage />);
  fireEvent.click(screen.getByRole("button", { name: "Link Account" }));
  fireEvent.focus(screen.getByRole("combobox", { name: "Delegated Account Handle or DID" }));
  fireEvent.click(screen.getByRole("option", { name: /Brand.*@brand.test/ }));
  expect(link).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Authorize Account" }));
  await waitFor(() => expect(link).toHaveBeenCalledWith(owner, "brand.test"));
});

test("edits a delegated account profile using its own session and updates delegated profile caches", async () => {
  const avatarBlob = { $type: "blob", ref: { $link: "bafkreinewavatar" }, mimeType: "image/jpeg", size: 4 };
  const snapshot: Editing.EditableProfileSnapshot = {
    cid: "brand-profile-cid",
    record: { $type: "app.bsky.actor.profile", displayName: "Brand PDS Name", description: "Brand Bio", avatar: { ref: "old-avatar" }, banner: { ref: "old-banner" } },
  };
  const load = spyOn(Editing, "loadEditableProfile").mockResolvedValue(snapshot);
  const save = spyOn(Editing, "saveEditableProfile").mockResolvedValue({
    cid: "brand-profile-cid-2",
    record: { $type: "app.bsky.actor.profile", displayName: "Updated Brand", description: "Updated Bio", avatar: avatarBlob },
  });
  const createObjectURL = spyOn(URL, "createObjectURL").mockReturnValue("blob:brand-avatar-preview");
  const revokeObjectURL = spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  restores.push(() => load.mockRestore(), () => save.mockRestore(), () => createObjectURL.mockRestore(), () => revokeObjectURL.mockRestore());

  const appView = getAtprotoNetwork().publicAppView;
  client.setQueryData(["brandPublicProfile", brand, appView], { did: brand, handle: "brand.test", displayName: "Brand", avatar: "https://cdn.example/avatar.jpg" });
  client.setQueryData(["brandAccounts", owner, brand, 0, "profile"], state.profile.data);

  await mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit Profile" }));
  expect(await screen.findByText("Update the public Bluesky profile for @brand.test.")).toBeTruthy();
  const nameInput = await screen.findByRole("textbox", { name: "Display Name" }) as HTMLInputElement;
  expect(nameInput.value).toBe("Brand PDS Name");
  expect(load.mock.calls[0]?.[0]).toBe(state.connection.session!);

  const file = new File(["jpeg"], "brand.jpg", { type: "image/jpeg" });
  fireEvent.change(nameInput, { target: { value: "Updated Brand" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Bio" }), { target: { value: "Updated Bio" } });
  fireEvent.change(screen.getByLabelText("Avatar"), { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Remove Banner" }));
  fireEvent.click(screen.getByRole("button", { name: "Save Profile" }));

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit Profile" }) === null).toBe(true));
  expect(save).toHaveBeenCalledTimes(1);
  const options = save.mock.calls[0]![0];
  expect(options.session).toBe(state.connection.session!);
  expect(options.expectedDid).toBe(brand);
  expect(options.displayName).toBe("Updated Brand");
  expect(options.description).toBe("Updated Bio");
  expect(options.avatar).toBe(file);
  expect(options.banner).toBeNull();

  const expectedAvatarUrl = `https://pds.brand.test/xrpc/com.atproto.sync.getBlob?${new URLSearchParams({ did: brand, cid: "bafkreinewavatar" })}`;
  expect(client.getQueryData(["brandAccounts", owner, brand, 0, "profile"])).toMatchObject({
    did: brand,
    handle: "brand.test",
    displayName: "Updated Brand",
    description: "Updated Bio",
    avatar: expectedAvatarUrl,
    banner: undefined,
  });
  expect(client.getQueryData(["brandPublicProfile", brand, appView])).toMatchObject({
    did: brand,
    handle: "brand.test",
    displayName: "Updated Brand",
    avatar: expectedAvatarUrl,
  });
  expect(await screen.findByText("Profile Saved")).toBeTruthy();
});

test("rejects delegated profile edits when the acting account changes or session is unavailable", async () => {
  const load = spyOn(Editing, "loadEditableProfile").mockResolvedValue({ cid: "cid-1", record: { $type: "app.bsky.actor.profile", displayName: "Before" } });
  const save = spyOn(Editing, "saveEditableProfile").mockResolvedValue({ cid: "cid-2", record: { $type: "app.bsky.actor.profile", displayName: "After" } });
  restores.push(() => load.mockRestore(), () => save.mockRestore());

  let currentActorValid = true;
  state = {
    ...state,
    connection: {
      ...state.connection,
      assertCurrentActor: () => { if (!currentActorValid) throw new Error("The Acting Account Changed. Reopen Delegated Accounts."); },
    },
  } as unknown as typeof state;

  await mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit Profile" }));
  await screen.findByRole("textbox", { name: "Display Name" });
  currentActorValid = false;
  fireEvent.click(screen.getByRole("button", { name: "Save Profile" }));
  expect((await screen.findByRole("alert")).textContent).toBe("The Acting Account Changed. Reopen Delegated Accounts.");
  expect(save).not.toHaveBeenCalled();

  cleanup();
  state = { ...state, connection: { ...state.connection, session: undefined } } as unknown as typeof state;
  await mount();
  expect((screen.getByRole("button", { name: "Edit Profile" }) as HTMLButtonElement).disabled).toBe(true);
});

test("switches between Notifications and Posts tabs and scopes Mark Notifications Read to Notifications", async () => {
  await mount();
  const notificationsTab = screen.getByRole("tab", { name: /Notifications/ });
  const postsTab = screen.getByRole("tab", { name: "Posts" });
  expect(notificationsTab.getAttribute("aria-selected")).toBe("true");
  expect(postsTab.getAttribute("aria-selected")).toBe("false");
  expect(screen.getByRole("button", { name: "Mark Notifications Read" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();

  fireEvent.click(postsTab);
  expect(postsTab.getAttribute("aria-selected")).toBe("true");
  expect(notificationsTab.getAttribute("aria-selected")).toBe("false");
  expect(screen.queryByRole("button", { name: "Mark Notifications Read" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(state.refresh).toHaveBeenCalledTimes(1);

  fireEvent.click(notificationsTab);
  expect(screen.getByRole("button", { name: "Mark Notifications Read" })).toBeTruthy();
});
