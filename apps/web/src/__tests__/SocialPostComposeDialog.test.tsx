import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import * as draftStorage from "@/lib/composerDraftStorage";
import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as auth from "@/hooks/useAuth";
import * as storedAuth from "@/lib/auth";
import * as compose from "@/lib/blueskyComposeClient";
import * as refresh from "@/lib/socialPostRefresh";
import * as brandHooks from "@/hooks/useBrandAccounts";
import * as brandProfile from "@/lib/brandAccounts/brandAccountPublicProfile";
import * as catalog from "@/lib/blueskySocialClient";
import * as posts from "@/lib/blueskyPostClient";
import * as postLinks from "@/lib/blueskyPostLink";
import * as linkPreviewClient from "@/lib/composeLinkPreviewClient";
import * as threadClient from "@/lib/blueskyThreadClient";

import { DialogTrigger } from "@/components/ui/dialog";
import { SocialPostComposeDialog } from "@/components/Social/SocialPostComposeDialog";

const restores: (() => void)[] = [];
let cache: QueryClient;
const oauth = { getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }), did: "did:plc:viewer" } as unknown as OAuthSession;
const moderation: ModerationOpts = { userDid: oauth.did, prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
const post: AppBskyFeedDefs.PostView = { uri: "at://did:plc:alice/app.bsky.feed.post/one", cid: "bafyreia", author: { did: "did:plc:alice", handle: "alice.test" }, record: { $type: "app.bsky.feed.post", text: "Hello", createdAt: "2026-10-11T12:00:00Z" }, indexedAt: "2026-10-11T12:00:00Z" };
beforeEach(() => {
  const load = spyOn(draftStorage, "loadComposerDraft").mockResolvedValue(undefined);
  const save = spyOn(draftStorage, "saveComposerDraft").mockResolvedValue(undefined);
  restores.push(() => load.mockRestore(), () => save.mockRestore());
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

async function open(mode: "reply" | "quote") {
  const view = render(<QueryClientProvider client={cache}><SocialPostComposeDialog post={post} moderation={moderation} mode={mode} trigger={() => <DialogTrigger>Compose</DialogTrigger>} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Compose" }));
  const field = await screen.findByRole("textbox", { name: mode === "reply" ? "Reply Text" : "Quote Text" });
  return { view, field };
}

it("restores reply drafts only when the composer opens, without loading every feed card's draft", async () => {
  const load = spyOn(draftStorage, "loadComposerDraft");
  render(<QueryClientProvider client={cache}><SocialPostComposeDialog post={post} moderation={moderation} mode="reply" trigger={() => <DialogTrigger>Compose</DialogTrigger>} /></QueryClientProvider>);
  expect(load).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Compose" }));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
});

it.each(["reply", "quote"] as const)("previews native %s text and refreshes only after publishing", async mode => {
  const publish = spyOn(compose, "createBlueskyPost").mockResolvedValue({ uri: "at://did:plc:viewer/app.bsky.feed.post/new", cid: "bafyreia" });
  let stopped = false;
  const reload = spyOn(refresh, "refreshSocialPostQueries").mockReturnValue(() => { stopped = true; });
  restores.push(() => publish.mockRestore(), () => reload.mockRestore());
  const { view, field } = await open(mode);
  fireEvent.change(field, { target: { value: "**Formatted** *draft*" } });
  fireEvent.click(screen.getByRole("button", { name: "Post Viewer" }));
  expect(screen.getByRole("region", { name: "Post Preview" }).textContent).toBe("PreviewFormatted draft");
  expect(screen.getByRole("region", { name: "Post Preview" }).querySelector("em")?.textContent).toBe("draft");
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: mode === "reply" ? "Post Reply" : "Post Quote" }));
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(reload.mock.calls[0][1]).toBe(oauth.did);
  expect(reload.mock.calls[0][2]()).toBe(true);
  expect(publish.mock.calls[0][0].text).toBe("**Formatted** *draft*");
  expect(publish.mock.calls[0][0][mode === "reply" ? "replyTo" : "quoteTo"]).toBe(post);
  view.unmount();
  expect(stopped).toBe(true);
  expect(reload.mock.calls[0][2]()).toBe(false);
});

it("keeps the formatted draft and skips refresh when posting fails", async () => {
  const publish = spyOn(compose, "createBlueskyPost").mockRejectedValue(new Error("Posting Failed"));
  const reload = spyOn(refresh, "refreshSocialPostQueries");
  restores.push(() => publish.mockRestore(), () => reload.mockRestore());
  const { field } = await open("reply");
  fireEvent.change(field, { target: { value: "**Keep Me**" } });
  fireEvent.click(screen.getByRole("button", { name: "Post Reply" }));
  await screen.findByRole("alert");
  expect((field as HTMLTextAreaElement).value).toBe("**Keep Me**");
  fireEvent.click(screen.getByRole("button", { name: "Post Viewer" }));
  expect(screen.getByRole("region", { name: "Post Preview" }).textContent).toBe("PreviewKeep Me");
  expect(reload).not.toHaveBeenCalled();
});

it.each(["reply", "quote"] as const)("submits a %s with the keyboard shortcut and blocks duplicate pending submissions", async mode => {
  let finish!: (value: { uri: string; cid: string }) => void;
  const publish = spyOn(compose, "createBlueskyPost").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const reload = spyOn(refresh, "refreshSocialPostQueries").mockReturnValue(() => {});
  restores.push(() => publish.mockRestore(), () => reload.mockRestore());
  const { field } = await open(mode);
  fireEvent.change(field, { target: { value: "Keyboard Reply Or Quote" } });
  fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
  fireEvent.keyDown(field, { key: "Enter", metaKey: true });
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
  expect(publish.mock.calls[0][0][mode === "reply" ? "replyTo" : "quoteTo"]).toBe(post);
  await act(async () => finish({ uri: "at://did:plc:viewer/app.bsky.feed.post/new", cid: "cid" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it.each(["reply", "quote"] as const)("loads linked accounts in the shared %s dialog", async mode => {
  const accounts = spyOn(brandHooks, "useBrandAccounts").mockReturnValue(["did:plc:brand"]);
  const profile = spyOn(brandProfile, "getBrandAccountPublicProfile").mockImplementation(async did => ({
    did, handle: did === oauth.did ? "viewer.test" : "brand.test",
  }));
  const brandSession = spyOn(brandHooks, "useBrandAccountSession").mockReturnValue({
    session: undefined, error: undefined, retry: () => {}, assertCurrentActor: () => {}, generation: 0,
  });
  restores.push(() => accounts.mockRestore(), () => profile.mockRestore(), () => brandSession.mockRestore());
  await open(mode);
  const name = mode === "quote" ? "Quote As" : "Reply As";
  const picker = screen.getByRole("combobox", { name });
  expect(accounts).toHaveBeenCalledWith(oauth.did);
  await screen.findByRole("option", { name: "@brand.test" });
  expect((picker as HTMLSelectElement).value).toBe(oauth.did);
  fireEvent.change(picker, { target: { value: "did:plc:brand" } });
  await screen.findByText("Loading Selected Account…");
  expect((screen.getByRole("combobox", { name }) as HTMLSelectElement).value).toBe("did:plc:brand");
  expect(brandSession).toHaveBeenLastCalledWith(oauth.did, "did:plc:brand", true);
});

it("publishes the reply and follow-up together as a thread", async () => {
  const publish = spyOn(threadClient, "publishBlueskyThread").mockResolvedValue([]);
  const reload = spyOn(refresh, "refreshSocialPostQueries").mockReturnValue(() => {});
  restores.push(() => publish.mockRestore(), () => reload.mockRestore());
  const { field } = await open("reply");
  fireEvent.change(field, { target: { value: "First reply" } });
  fireEvent.click(screen.getByRole("button", { name: "Add Post" }));
  const followUp = screen.getByRole("textbox", { name: "Post 2 Text" });
  const submit = screen.getByRole("button", { name: "Post Thread" });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(followUp, { target: { value: "Follow-up" } });
  fireEvent.click(submit);
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
  const { session, publication } = publish.mock.calls[0][0];
  expect(session).toBe(oauth);
  expect(publication.segments.map(segment => segment.draft.text)).toEqual(["First reply", "Follow-up"]);
  expect(publication.segments[0].draft.replyTo).toBe(post);
  expect(publication.segments[1].draft.replyTo).toBeUndefined();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("restores draft authors and requires a replacement when an author is no longer linked", async () => {
  const missing = "did:plc:unlinked";
  const load = spyOn(draftStorage, "loadComposerDraft").mockResolvedValue({
    version: 1, did: oauth.did,
    segments: [{ id: "one", text: "Personal quote" }, { id: "two", text: "Previously delegated", actorDid: missing }],
  });
  const linked = spyOn(brandHooks, "useBrandAccounts").mockReturnValue([]);
  const session = spyOn(brandHooks, "useBrandAccountSession").mockReturnValue({
    session: undefined, error: undefined, retry: () => {}, assertCurrentActor: () => {}, generation: 0,
  });
  const profile = spyOn(brandProfile, "getBrandAccountPublicProfile").mockResolvedValue({ did: oauth.did, handle: "viewer.test" });
  restores.push(...[load, linked, session, profile].map(spy => () => spy.mockRestore()));
  await open("quote");
  const picker = screen.getByRole("combobox", { name: "Post 2 As" }) as HTMLSelectElement;
  expect(picker.value).toBe(missing);
  expect((screen.getByRole("button", { name: "Post Thread" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(picker, { target: { value: oauth.did } });
  expect((screen.getByRole("button", { name: "Post Thread" }) as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByRole("textbox", { name: "Post 2 Text" }) as HTMLTextAreaElement).value).toBe("Previously delegated");
});

it("rechecks the quote target and publishes using the selected delegated account", async () => {
  const brand = { did: "did:plc:brand", getTokenInfo: oauth.getTokenInfo } as unknown as OAuthSession;
  const target = { ...post, viewer: { embeddingDisabled: false } };
  const lookup = spyOn(posts, "getBlueskyPostThread").mockResolvedValue({ thread: { $type: "app.bsky.feed.defs#threadViewPost", post: target } });
  const publish = spyOn(compose, "createBlueskyPost").mockResolvedValue({ uri: target.uri, cid: target.cid });
  const spies = [
    lookup, publish,
    spyOn(brandHooks, "useBrandAccounts").mockReturnValue([brand.did]),
    spyOn(brandHooks, "useBrandAccountSession").mockReturnValue({ session: brand, error: undefined, retry: () => {}, assertCurrentActor: () => {}, generation: 0 }),
    spyOn(brandProfile, "getBrandAccountPublicProfile").mockImplementation(async did => ({ did, handle: "handle.test" })),
    spyOn(catalog, "getBlueskySocialCatalog").mockResolvedValue({ feeds: [], moderation: { ...moderation, userDid: brand.did } }),
  ];
  restores.push(...spies.map(spy => () => spy.mockRestore()));
  const { field } = await open("quote");
  fireEvent.change(field, { target: { value: "Quoted from our account" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Quote As" }), { target: { value: brand.did } });
  fireEvent.click(await screen.findByRole("button", { name: "Post Quote" }));
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
  expect(lookup.mock.calls[0][0]).toMatchObject({ session: brand, uri: post.uri });
  expect(publish.mock.calls[0][0]).toMatchObject({ session: brand, quoteTo: target, text: "Quoted from our account" });
});

it.each(["reply", "quote"] as const)("keeps the selected authors with their posts in a %s thread", async mode => {
  const brand = { did: "did:plc:brand", getTokenInfo: oauth.getTokenInfo } as unknown as OAuthSession;
  const publish = spyOn(threadClient, "publishBlueskyThread").mockResolvedValue([]);
  const spies = [
    publish,
    spyOn(brandHooks, "useBrandAccounts").mockReturnValue([brand.did]),
    spyOn(brandHooks, "useBrandAccountSession").mockReturnValue({ session: brand, error: undefined, retry: () => {}, assertCurrentActor: () => {}, generation: 0 }),
    spyOn(brandProfile, "getBrandAccountPublicProfile").mockImplementation(async did => ({ did, handle: "handle.test" })),
    spyOn(catalog, "getBlueskySocialCatalog").mockResolvedValue({ feeds: [], moderation: { ...moderation, userDid: brand.did } }),
  ];
  restores.push(...spies.map(spy => () => spy.mockRestore()));
  const { field } = await open(mode);
  fireEvent.change(field, { target: { value: "Personal first post" } });
  fireEvent.click(screen.getByRole("button", { name: "Add Post" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Post 2 Text" }), { target: { value: "Delegated follow-up" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Post 2 As" }), { target: { value: brand.did } });
  fireEvent.click(screen.getByRole("button", { name: "Add Post" }));
  expect((screen.getByRole("combobox", { name: "Post 3 As" }) as HTMLSelectElement).value).toBe(brand.did);
  fireEvent.change(screen.getByRole("combobox", { name: "Post 3 As" }), { target: { value: oauth.did } });
  fireEvent.change(screen.getByRole("textbox", { name: "Post 3 Text" }), { target: { value: "Personal follow-up" } });
  fireEvent.click(screen.getByRole("button", { name: "Move Post 3 Up" }));
  fireEvent.click(screen.getByRole("button", { name: "Post Thread" }));
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
  const { publication } = publish.mock.calls[0][0];
  expect(publication.segments.map(({ draft }) => [draft.actorDid, draft.text])).toEqual([
    [oauth.did, "Personal first post"], [oauth.did, "Personal follow-up"], [brand.did, "Delegated follow-up"],
  ]);
  expect(publication.segments[0].draft[mode === "reply" ? "replyTo" : "quoteTo"]).toBe(post);
});

it("places the reply target above the editor and the quoted post preview below the editor", async () => {
  const reply = await open("reply");
  const replyTarget = document.querySelector("[data-composer-reply-target]");
  expect(replyTarget).toBeTruthy();
  expect(replyTarget!.compareDocumentPosition(reply.field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
  reply.view.unmount();

  const quote = await open("quote");
  const quotePreview = document.querySelector("[data-composer-quote-preview]");
  expect(quotePreview).toBeTruthy();
  expect(quotePreview!.className).toContain("composer-quote-bar");
  expect(quote.field.compareDocumentPosition(quotePreview!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
});

it("turns a pasted Bluesky post link from another client into a reply with a quote instead of a link card", async () => {
  const quotedPost: AppBskyFeedDefs.PostView = {
    uri: "at://did:plc:carol/app.bsky.feed.post/3l2abc456def7",
    cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
    author: { did: "did:plc:carol", handle: "carol.test", displayName: "Carol" },
    record: { $type: "app.bsky.feed.post", text: "Quoted via Deer", createdAt: "2026-10-11T12:00:00Z" },
    indexedAt: "2026-10-11T12:00:00Z",
  };
  const resolveQuote = spyOn(postLinks, "resolveBlueskyPostLink").mockResolvedValue(quotedPost);
  const fetchPreview = spyOn(linkPreviewClient, "fetchComposeLinkPreview").mockResolvedValue({
    uri: "https://deer.social/profile/carol.test/post/3l2abc456def7",
    title: "Should Not Be Embedded As Link",
    description: "",
  });
  const publish = spyOn(compose, "createBlueskyPost").mockResolvedValue({ uri: "at://did:plc:viewer/app.bsky.feed.post/new", cid: "bafyreia" });
  const reload = spyOn(refresh, "refreshSocialPostQueries").mockReturnValue(() => {});
  restores.push(() => resolveQuote.mockRestore(), () => fetchPreview.mockRestore(), () => publish.mockRestore(), () => reload.mockRestore());

  const { field } = await open("reply");
  fireEvent.change(field, { target: { value: "See this https://deer.social/profile/carol.test/post/3l2abc456def7" } });

  await waitFor(() => expect(screen.getByText("Quoted via Deer")).toBeTruthy());
  expect(screen.getByRole("button", { name: "Remove Quote" })).toBeTruthy();
  expect(fetchPreview).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Post Reply" }));
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
  expect(publish.mock.calls[0][0].replyTo).toBe(post);
  expect(publish.mock.calls[0][0].quoteTo).toEqual(quotedPost);
  expect(publish.mock.calls[0][0].linkPreview).toBeUndefined();
});

it("keeps a pasted quote when the raw link is deleted and allows removing the quote without falling back to a link card", async () => {
  const quotedPost: AppBskyFeedDefs.PostView = {
    uri: "at://did:plc:carol/app.bsky.feed.post/3l2abc456def7",
    cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
    author: { did: "did:plc:carol", handle: "carol.test", displayName: "Carol" },
    record: { $type: "app.bsky.feed.post", text: "Latched Quote", createdAt: "2026-10-11T12:00:00Z" },
    indexedAt: "2026-10-11T12:00:00Z",
  };
  const resolveQuote = spyOn(postLinks, "resolveBlueskyPostLink").mockResolvedValue(quotedPost);
  const fetchPreview = spyOn(linkPreviewClient, "fetchComposeLinkPreview").mockResolvedValue({
    uri: "https://blacksky.community/profile/carol.test/post/3l2abc456def7",
    title: "Link Card",
    description: "",
  });
  restores.push(() => resolveQuote.mockRestore(), () => fetchPreview.mockRestore());

  const { field } = await open("reply");
  fireEvent.change(field, { target: { value: "https://blacksky.community/profile/carol.test/post/3l2abc456def7" } });
  await waitFor(() => expect(screen.getByText("Latched Quote")).toBeTruthy());

  // Removing the URL from the text keeps the attached quote.
  fireEvent.change(field, { target: { value: "Adding my comment" } });
  expect(screen.getByText("Latched Quote")).toBeTruthy();

  // Clicking Remove Quote clears the quote and does not trigger a link preview card.
  fireEvent.click(screen.getByRole("button", { name: "Remove Quote" }));
  expect(screen.queryByText("Latched Quote")).toBeNull();
  expect(fetchPreview).not.toHaveBeenCalled();
});
