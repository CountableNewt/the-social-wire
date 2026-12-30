import { describe, expect, it, mock, spyOn } from "bun:test";
import * as Terminology from "@/hooks/useSocialTerminology";
import { socialTerms } from "@/lib/socialTerminology";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as TealClient from "@/lib/tealListeningStatus";
import { renderToStaticMarkup } from "react-dom/server";
import { interpretLabelValueDefinition, type AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import { SocialComposerQuotePreview } from "@/components/Social/Composer/SocialComposerQuotePreview";
import { SocialPostCard } from "@/components/Social/SocialPostCard";
import { moderateSocialPost } from "@/components/Social/socialModeration";
import { SocialRichText } from "@/components/Social/SocialRichText";

const author = {
  did: "did:plc:other",
  handle: "other.test",
  displayName: "Other",
};
const moderation: ModerationOpts = {
  userDid: "did:plc:viewer",
  prefs: {
    adultContentEnabled: false,
    labels: {},
    labelers: [{ did: "did:plc:labeler", labels: {} }],
    mutedWords: [],
    hiddenPosts: [],
  },
};
function item(
  overrides: Partial<AppBskyFeedDefs.PostView> = {},
): AppBskyFeedDefs.FeedViewPost {
  return {
    post: {
      uri: "at://did:plc:other/app.bsky.feed.post/3abc",
      cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
      author,
      record: {
        $type: "app.bsky.feed.post",
        text: "Visible post",
        createdAt: "2026-10-09T10:00:00.000Z",
      },
      indexedAt: "2026-10-09T10:00:00.000Z",
      ...overrides,
    },
  };
}
function card(value: AppBskyFeedDefs.FeedViewPost, prefs = moderation) {
  return renderToStaticMarkup(
    <SocialPostCard item={value} moderation={prefs} />,
  );
}

describe("Social Post Rendering", () => {
  it("reveals warned post content without changing preferences and resets on a new label", () => {
    const warningPrefs: ModerationOpts = { ...moderation, labelDefs: { "did:plc:labeler": [interpretLabelValueDefinition({ identifier: "spoiler", severity: "alert", blurs: "content", defaultSetting: "warn", locales: [{ lang: "en", name: "Spoiler", description: "Plot Details" }] }, "did:plc:labeler")] } };
    const value = item({ labels: [{ src: "did:plc:labeler", uri: item().post.uri, val: "spoiler", cts: "2026-10-09T10:00:00Z" }] });
    const view = render(<SocialPostCard item={value} moderation={warningPrefs} />);
    try {
      expect(screen.queryByText("Visible post")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Show Post" }));
      expect(screen.getByText("Visible post")).toBeTruthy();
      view.rerender(<SocialPostCard item={{ post: { ...value.post, labels: [...value.post.labels!, { ...value.post.labels![0], cts: "2026-10-10T10:00:00Z" }] } }} moderation={warningPrefs} />);
      expect(screen.queryByText("Visible post")).toBeNull();
      const source = value.post;
      view.rerender(<SocialPostCard item={item({ embed: { $type: "app.bsky.embed.record#view", record: {
        $type: "app.bsky.embed.record#viewRecord", uri: source.uri, cid: source.cid, author: source.author,
        value: { ...source.record as object, text: "Warned Quoted Body" }, indexedAt: source.indexedAt, labels: source.labels,
      } } })} moderation={warningPrefs} />);
      expect(Boolean(screen.queryByText("Warned Quoted Body"))).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "Show Quoted Post" }));
      expect(Boolean(screen.queryByText("Warned Quoted Body"))).toBe(true);
    } finally { cleanup(); }
  });

  it("renders the complete body and trailing facets after upstream post text limits", () => {
    const prefix = "🦋".repeat(1100) + "\n\n", text = prefix + "Complete Tail";
    const value = item({ record: { $type: "app.bsky.feed.post", text, createdAt: "2026-10-09T10:00:00.000Z", facets: [{ index: { byteStart: new TextEncoder().encode(prefix).length, byteEnd: new TextEncoder().encode(text).length }, features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://example.com/tail" }] }] } });
    const element = document.createElement("div"); element.innerHTML = card(value);
    const body = element.querySelector('[data-social-feed-section="body"]')!;
    expect(body.textContent).toBe("🦋".repeat(1100) + "Complete Tail");
    expect(body.querySelector("a")?.textContent).toBe("Complete Tail");
    expect(body.querySelector("a")?.getAttribute("href")).toBe("https://example.com/tail");
    expect(body.querySelector('[class*="line-clamp"]')).toBeNull();
  });
  it("shows the full Bridgy original with native preview facets and safe continuation links", () => {
    const prefix = "@reader " + "🦋".repeat(280);
    const record = {
      $type: "app.bsky.feed.post", createdAt: "2026-12-13T18:40:32Z", text: prefix + " […]",
      facets: [{ index: { byteStart: 0, byteEnd: 7 }, features: [{ $type: "app.bsky.richtext.facet#mention", did: "did:plc:reader" }] }],
      bridgyOriginalUrl: "https://social.example/@writer/1",
      bridgyOriginalText: '<p><a href="https://social.example/@reader">@<span>reader</span></a> ' + "🦋".repeat(280)
        + ' says</p><blockquote><p>Cost &amp; details<br><a href="https://example.com/tail"><span class="invisible">https://</span>Tail</a></p>'
        + '<p>Final paragraph</p></blockquote><script>alert(1)</script><img src="https://example.com/pixel"><a href="javascript:alert(1)">Plain</a>',
    };
    const element = document.createElement("div");
    element.innerHTML = card(item({ record }));
    const body = element.querySelector('[data-social-feed-section="body"]')!;
    expect(body.textContent).toBe(prefix + " says\n\nCost & details\nTail\n\nFinal paragraph\n\nPlain");
    expect(body.querySelector("script,img")).toBeNull();
    const links = body.querySelectorAll("a");
    expect(links.length).toBe(2);
    expect(links[0]!.textContent).toBe("@reader");
    expect(links[1]!.getAttribute("href")).toBe("https://example.com/tail");
    expect(record.text).toBe(prefix + " […]");
    const muted: ModerationOpts = { ...moderation, prefs: { ...moderation.prefs, mutedWords: [{ value: "paragraph", targets: ["content"], actorTarget: "all" }] } };
    expect(card(item({ record }), muted)).not.toContain("Final paragraph");
    const quoted = item({ embed: { $type: "app.bsky.embed.record#view", record: {
      $type: "app.bsky.embed.record#viewRecord", uri: "at://did:plc:quoted/app.bsky.feed.post/long", cid: item().post.cid,
      author: { did: "did:plc:quoted", handle: "quoted.test" }, value: record, indexedAt: record.createdAt,
    } } });
    expect(card(quoted)).toContain("Final paragraph");
    expect(card(quoted, muted)).not.toContain("Final paragraph");
  });
  it("keeps the Bluesky text if the original does not match the preview or the post is complete", () => {
    const record = {
      $type: "app.bsky.feed.post", createdAt: "2026-12-13T18:40:32Z", text: "Preview […]",
      bridgyOriginalUrl: "https://social.example/@writer/1", bridgyOriginalText: "<p>Unrelated content</p>",
    };
    expect(card(item({ record }))).toContain("Preview […]");
    expect(card(item({ record: { ...record, text: "Unrelated" } }))).not.toContain("Unrelated content");
  });
  it("shows the full Wafrn fullText body with links, moderation, and literal asterisks beyond 300 characters", () => {
    const record = {
      $type: "app.bsky.feed.post", createdAt: "2026-12-22T16:39:33.252Z",
      text: "Anonymous asked: Would it be possible to send woots through linotype? I really want to use molten lead for something. \n\nPlease do create an issue for that on https://codeberg.org/wafrn/wafrn \n\nIt wouod be filter them by author…\n\nHere is the thing: its reusing code for the dashboard and feeds. B[...]",
      fediverseId: "https://app.wafrn.net/fediverse/post/01a29e9f-5a84-73ea-9734-6e2f424ce590",
      fullText: '<p>anonymous <a href="https://app.wafrn.net/fediverse/post/01a29e9f-5a84-73ea-9734-6e2f424ce590">asked</a> </p> <blockquote>Would it be possible to send woots through linotype? I really want to use molten lead for something. </blockquote> <p>Please do create an issue for that on <a href="https://codeberg.org/wafrn/wafrn" rel="noopener noreferrer" target="_blank">https://codeberg.org/wafrn/wafrn</a> </p>\n<p>It wouod be filter them by author…</p>\n<p>Here is the thing: its reusing code for the dashboard and feeds. But the real problem is “how to make the ui for this nice”</p>',
    };
    const element = document.createElement("div");
    element.innerHTML = card(item({ record }));
    const body = element.querySelector('[data-social-feed-section="body"]')!;
    expect(body.textContent).toContain("But the real problem is “how to make the ui for this nice”");
    expect(body.textContent).not.toContain("B[...]");
    const links = Array.from(body.querySelectorAll("a"));
    expect(links.map(link => link.getAttribute("href"))).toEqual([
      "https://app.wafrn.net/fediverse/post/01a29e9f-5a84-73ea-9734-6e2f424ce590",
      "https://codeberg.org/wafrn/wafrn",
    ]);
    const muted: ModerationOpts = { ...moderation, prefs: { ...moderation.prefs, mutedWords: [{ value: "ui for this nice", targets: ["content"], actorTarget: "all" }] } };
    expect(card(item({ record }), muted)).not.toContain("ui for this nice");
    const quoted = item({ embed: { $type: "app.bsky.embed.record#view", record: {
      $type: "app.bsky.embed.record#viewRecord", uri: "at://did:plc:quoted/app.bsky.feed.post/wafrn", cid: item().post.cid,
      author: { did: "did:plc:quoted", handle: "wafrn.net" }, value: record, indexedAt: record.createdAt,
    } } });
    expect(card(quoted)).toContain("But the real problem is “how to make the ui for this nice”");
    expect(card(quoted, muted)).not.toContain("ui for this nice");

    const customAsk = {
      $type: "app.bsky.feed.post", createdAt: "2026-12-22T16:39:33.252Z",
      text: "Cora :badge: asked: Will we get *blinks cutely* tags? I just need some e[...]",
      fediverseId: "https://app.wafrn.net/fediverse/post/ask-2",
      fullText: '<p>@user@app.wafrn.net <a href="https://app.wafrn.net/fediverse/post/ask-2">asked</a> </p> <blockquote>Will we get *blinks cutely* tags?</blockquote> <p>I just need some energy to do it.</p>',
    };
    const askEl = document.createElement("div");
    askEl.innerHTML = card(item({ record: customAsk }));
    expect(askEl.querySelector('[data-social-feed-section="body"]')?.textContent).toContain("I just need some energy to do it.");
    expect(askEl.querySelector('[data-social-feed-section="body"] em')).toBeNull();

    const spoofed = { ...record, text: "Unrelated preview [...]" };
    expect(card(item({ record: spoofed }))).toContain("Unrelated preview [...]");
    const edited = { ...record, originalText: "Old", updatedAt: "2026-12-22T16:40:00.000Z" };
    expect(card(item({ record: edited }))).toContain("B[...]");
  });
  it("renders the full long quoted post and still moderates words beyond character 300", () => {
    const text = "Visible content ".repeat(250) + "secret-tail";
    const quoted = item({ embed: { $type: "app.bsky.embed.record#view", record: {
      $type: "app.bsky.embed.record#viewRecord", uri: "at://did:plc:quoted/app.bsky.feed.post/long", cid: item().post.cid,
      author: { did: "did:plc:quoted", handle: "quoted.test" },
      value: { $type: "app.bsky.feed.post", text, createdAt: "2026-10-09T10:00:00.000Z" }, indexedAt: "2026-10-09T10:00:00.000Z",
    } } });
    expect(card(quoted)).toContain("secret-tail");
    const muted: ModerationOpts = { ...moderation, prefs: { ...moderation.prefs, mutedWords: [{ value: "secret-tail", targets: ["content"], actorTarget: "all" }] } };
    expect(card(quoted, muted)).not.toContain("secret-tail");
    expect(card(item({ record: { $type: "app.bsky.feed.post", text, createdAt: "2026-10-09T10:00:00.000Z" } }), muted)).not.toContain("secret-tail");
  });
  it("shows profile pronouns beside the author name", () => {
    const element = document.createElement("div");
    element.innerHTML = card(item({ author: { ...author, pronouns: "  they/them  " } }));
    const pronouns = Array.from(element.querySelectorAll("span")).find(node => node.textContent === "they/them")!;
    expect(pronouns.textContent).toBe("they/them");
    expect(pronouns.className).toContain("text-muted-foreground");
    expect(pronouns.closest("a")!.textContent).toBe("Other they/them");
  });
  it("omits absent and blank author pronouns", () => {
    for (const pronouns of [undefined, "", "   "]) {
      const element = document.createElement("div");
      element.innerHTML = card(item({ author: { ...author, pronouns } }));
      expect(element.querySelector("[data-social-feed-section=author] a.block")?.textContent).toBe("Other");
    }
  });
  it("shows a linked yellow feed avatar and one attribution chip per reposter", () => {
    const sourceFeed = { kind: "feed" as const, uri: "at://did:plc:feed/app.bsky.feed.generator/science",
      name: "Science", avatar: "https://images.example/science.png", pinned: false };
    const value = { ...item(), sourceFeed, repostedBy: [author, { did: "did:plc:friend", handle: "friend.test", displayName: "Friend" }] };
    const element = document.createElement("div");
    element.innerHTML = card(value);
    const chip = element.querySelector('a[aria-label="From Feed: Science"]')!;
    expect(Array.from(chip.classList)).toEqual(expect.arrayContaining([
      "social-attribution-chip", "[--action-hue:100]", "[--action-light-fill:0.955_0.075]", "[--action-dark-fill:0.36_0.09]",
    ]));
    expect(chip.className).not.toContain("dark:bg-yellow-950");
    expect(chip.className).not.toContain("dark:border-yellow-700");
    expect(chip.textContent).toBe("Science");
    expect(chip.getAttribute("href")).toBe(`/social?feed=${encodeURIComponent(sourceFeed.uri)}`);
    expect(chip.querySelector("img")?.getAttribute("src")).toBe(sourceFeed.avatar);
    expect(Array.from(element.querySelectorAll("p")).map(p => p.textContent).filter(text => text?.startsWith("Reposted by")))
      .toEqual(["Reposted by Other", "Reposted by Friend"]);
  });
  it("shows the reposter's own pronouns beside their attribution name", () => {
    const value = item();
    value.reason = { $type: "app.bsky.feed.defs#reasonRepost", by: {
      did: "did:plc:reposter", handle: "reposter.test", displayName: "Reposter", pronouns: "she/her",
      viewer: { followedBy: "at://did:plc:reposter/app.bsky.graph.follow/in", following: "at://did:plc:viewer/app.bsky.graph.follow/out" },
    }, indexedAt: value.post.indexedAt };
    const element = document.createElement("div");
    element.innerHTML = card(value);
    const pronouns = Array.from(element.querySelectorAll("span")).find(node => node.textContent === "she/her")!;
    expect(pronouns.textContent).toBe("she/her");
    expect(pronouns.hasAttribute("data-pronouns")).toBe(true);
    expect(pronouns.closest("p")?.className).toContain("[&_[data-pronouns]]:text-inherit");
    const link = pronouns.closest("a")!;
    expect(link.textContent).toBe("Reposter she/her");
    expect(link.nextElementSibling?.textContent).toBe("Mutuals");
    expect(link.nextElementSibling?.classList.contains("text-inherit")).toBe(true);
    expect(link.parentElement?.classList.contains("items-center")).toBe(true);
    expect(link.parentElement?.classList.contains("flex-wrap")).toBe(true);
  });
  it("hides pronouns with moderated author and reposter identities", () => {
    const hidden = { ...author, pronouns: "private-pronouns", labels: [{
      src: "did:plc:labeler", uri: `at://${author.did}/app.bsky.actor.profile/self`, val: "!hide", cts: "2026-10-09T10:00:00Z",
    }] };
    expect(card(item({ author: hidden }))).not.toContain("private-pronouns");
    const value = item();
    value.reason = { $type: "app.bsky.feed.defs#reasonRepost", by: hidden, indexedAt: value.post.indexedAt };
    expect(card(value)).not.toContain("private-pronouns");
  });
  it("shows a quoted author's avatar, pronouns beside the name, and handle", () => {
    const html = card(item({ embed: { $type: "app.bsky.embed.record#view", record: {
      $type: "app.bsky.embed.record#viewRecord", uri: "at://did:plc:quoted/app.bsky.feed.post/abc", cid: item().post.cid,
      author: { did: "did:plc:quoted", handle: "quoted.test", displayName: "Quoted", pronouns: "he/him", avatar: "https://example.com/quoted-avatar.png" },
      value: { $type: "app.bsky.feed.post", text: "Quoted post", createdAt: "2026-10-09T10:00:00.000Z" },
      indexedAt: "2026-10-09T10:00:00.000Z",
    } } }));
    const element = document.createElement("div");
    element.innerHTML = html;
    const pronouns = Array.from(element.querySelectorAll("blockquote span")).find(node => node.textContent === "he/him")!;
    expect(pronouns.closest("a")!.textContent).toBe("Quoted he/him");
    expect(element.querySelector('blockquote img[width="28"]')).not.toBeNull();
    expect(element.querySelector("blockquote")?.textContent).toContain("@quoted.test");
  });
  it("shows the nested quoted author's identity and opens the directly selected quote", () => {
    const post = item().post;
    const makeQuote = (handle: string) => ({
      $type: "app.bsky.embed.record#viewRecord" as const,
      uri: `at://did:plc:${handle}/app.bsky.feed.post/quote`, cid: post.cid, indexedAt: post.indexedAt,
      author: { did: `did:plc:${handle}`, handle: `${handle}.test`, displayName: handle, pronouns: "they/them", avatar: `https://example.com/${handle}.png` },
      value: { $type: "app.bsky.feed.post", text: `A post by ${handle}`, createdAt: post.indexedAt },
    });
    const inner = makeQuote("jules");
    const outer = { ...makeQuote("mara"), embeds: [{ $type: "app.bsky.embed.record#view" as const, record: inner }] };
    const value = item({ embed: { $type: "app.bsky.embed.record#view", record: outer } });
    const opened: string[] = [];
    const view = render(<SocialPostCard item={value} moderation={moderation} onOpenPost={post => opened.push(post.uri)} />);
    try {
      const nested = view.container.querySelector("blockquote blockquote")!;
      expect(nested.textContent).toContain("@jules.test");
      expect(nested.textContent).toContain("they/them");
      expect(nested.querySelector('img[width="28"]')).not.toBeNull();
      fireEvent.click(screen.getByText("A post by jules"));
      expect(opened).toEqual([inner.uri]);
      fireEvent.click(screen.getByText("A post by mara"));
      expect(opened).toEqual([inner.uri, outer.uri]);
    } finally { cleanup(); }
  });
  it("names stable post sections so background embed growth can preserve the reading position", () => {
    const value = item({ embed: { $type: "app.bsky.embed.external#view", external: {
      uri: "https://example.com/article", title: "Article", description: "Preview",
    } } });
    const html = renderToStaticMarkup(<SocialPostCard item={value} moderation={moderation} actions={<button>Reply</button>} />);
    const element = document.createElement("div");
    element.innerHTML = html;
    for (const section of ["author", "body", "embed", "actions"]) {
      expect(element.querySelector(`[data-social-feed-section="${section}"]`)).not.toBeNull();
    }
    expect(element.querySelector('[data-social-feed-section="actions"]')!.textContent).toBe("Reply");
  });
  it("places a compact timestamp in the author header using the post creation time", () => {
    const value = item({ indexedAt: "2026-10-10T12:00:00.000Z" });
    const html = card(value);
    expect(html).toMatch(/datetime="2026-10-09T10:00:00\.000Z"/i);
    expect(html.indexOf("<time")).toBeLessThan(html.indexOf("Visible post"));
    expect(html).toMatch(/<time[^>]*>\d+(s|m|h|d|mo|y)<\/time>/);
    expect(html).toContain("ml-auto self-start shrink-0");
    const detail = renderToStaticMarkup(<SocialPostCard item={value} moderation={moderation} detailedTimestamp />);
    expect(detail.indexOf("<time")).toBeGreaterThan(detail.indexOf("Visible post"));
    expect(detail).toContain(new Date("2026-10-09T10:00:00.000Z").toLocaleString());
  });
  it("keeps the card surface flat and scopes author hover links to the avatar, display name, and handle", () => {
    const html = card(item());
    const element = document.createElement("div");
    element.innerHTML = html;
    const article = element.querySelector("article")!;
    expect(article.classList.contains("social-post-surface")).toBe(false);
    const authorSection = element.querySelector('[data-social-feed-section="author"]')!;
    expect(authorSection.querySelector(".flex-1")).toBeNull();
    const authorLinks = Array.from(authorSection.querySelectorAll("a"));
    expect(authorLinks).toHaveLength(3);
    expect(authorLinks[1]!.parentElement!.classList.contains("items-start")).toBe(true);
    expect(authorLinks[1]!.classList.contains("max-w-full")).toBe(true);
    expect(authorLinks[2]!.classList.contains("max-w-full")).toBe(true);
  });
  it("loads listening activity only for visible authors and shares it between feed and detail", async () => {
    const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    const onOpen = mock(() => {});
    const restores: (() => void)[] = [];
    for (const [name, value] of Object.entries({
      getComputedStyle: window.getComputedStyle.bind(window),
      PointerEvent: window.MouseEvent,
      requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0),
      cancelAnimationFrame: clearTimeout,
    })) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
      Object.defineProperty(globalThis, name, { configurable: true, value });
      restores.push(() => { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });
    }
    const observers = new Set<IntersectionObserverCallback>();
    const original = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe() { observers.add(this.callback); }
      disconnect() { observers.delete(this.callback); }
    } });
    const load = spyOn(TealClient, "loadTealListeningStatus").mockResolvedValue({
      trackName: "Teardrop", artists: ["Massive Attack"], startedAt: Date.now(), expiresAt: Date.now() + 60_000,
    });
    try {
      const value = item();
      value.reason = { $type: "app.bsky.feed.defs#reasonRepost", by: { did: "did:plc:another", handle: "another.test" }, indexedAt: value.post.indexedAt };
      render(<QueryClientProvider client={cache}>
        <SocialPostCard item={value} moderation={moderation} onOpen={onOpen} />
        <SocialPostCard item={item()} moderation={moderation} detailedTimestamp />
        <SocialComposerQuotePreview post={item({ author: { ...author, did: "did:plc:composer" } }).post} moderation={moderation} />
        <SocialPostCard showListening={false} analyticsSurface="messages" item={item({ author: { ...author, did: "did:plc:chat" } })} moderation={moderation} />
        <SocialPostCard item={item({ author: { ...author, did: "did:plc:blocked", viewer: { blockedBy: true } } })} moderation={moderation} />
      </QueryClientProvider>);
      expect(load).not.toHaveBeenCalled();
      for (const notify of observers) notify([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
      const name = "Listening to Teardrop by Massive Attack on teal.fm";
      const badges = await screen.findAllByRole("button", { name });
      expect(badges).toHaveLength(2);
      const badge = badges[0];
      expect(badge.closest("a")).toBeNull();
      expect(screen.queryByRole("status", { name })).toBeNull();
      expect(load).toHaveBeenCalledTimes(1);
      expect(load).toHaveBeenCalledWith(author.did, expect.any(AbortSignal));
      fireEvent.focus(badge);
      expect((await screen.findByRole("tooltip")).textContent).toContain("teal.fm");
      fireEvent.blur(badge);
      await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
      fireEvent.mouseEnter(badge);
      fireEvent.mouseMove(badge);
      expect((await screen.findByRole("tooltip")).textContent).toContain("Teardrop");
      fireEvent.keyDown(badge, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
      fireEvent.pointerDown(badge);
      fireEvent.pointerUp(badge);
      fireEvent.click(badge);
      expect(onOpen).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByRole("tooltip").textContent).toContain("Massive Attack"));
    } finally {
      cleanup();
      cache.clear();
      load.mockRestore();
      restores.forEach(restore => restore());
      if (original) Object.defineProperty(globalThis, "IntersectionObserver", original);
      else Reflect.deleteProperty(globalThis, "IntersectionObserver");
    }
  });
  it("renders plain text, attribution and canonical Bluesky links", () => {
    const value = item({
      record: {
        $type: "app.bsky.feed.post",
        text: "<script>alert(1)</script>",
        createdAt: "2026-10-09T10:00:00.000Z",
      },
    });
    value.reason = {
      $type: "app.bsky.feed.defs#reasonRepost",
      by: author,
      indexedAt: "2026-10-09T10:00:00.000Z",
    };
    const html = card(value);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    const element = document.createElement("div"); element.innerHTML = html;
    expect(element.textContent).toContain("Reposted by Other");
    expect(html).toContain("lucide-repeat-2");
    expect(html.indexOf("Reposted ")).toBeLessThan(html.indexOf("Open Profile: Other"));
    expect(html).toContain(
      "https://bsky.app/profile/did:plc:other/post/3abc",
    );
  });
  it("adds a small reply glyph before the author without revealing unavailable or withheld parents", () => {
    const value = item();
    const parent = { ...value.post, $type: "app.bsky.feed.defs#postView" as const };
    value.reply = { root: parent, parent };
    const html = card(value);
    expect(html).toContain("lucide-message-circle");
    expect(html.indexOf("Replying To")).toBeLessThan(html.indexOf("Open Profile: Other"));
    const unavailable = card({ ...value, reply: { root: parent, parent: { $type: "app.bsky.feed.defs#notFoundPost", uri: value.post.uri, notFound: true } } });
    expect(unavailable).toContain("lucide-message-circle");
    expect(unavailable).toContain("Replying To an unavailable Post");
    const withheld = card({ ...value, reply: { root: parent, parent: { ...parent, author: { ...author, viewer: { muted: true } } } } });
    expect(withheld).toBe("");
  });
  it("opens the attributed parent or quote from its chip without opening the enclosing post", () => {
    const value = item();
    const author = { did: "did:plc:jules", handle: "jules.test", displayName: "Jules Test", pronouns: " they/them ", avatar: "https://example.com/jules.jpg" };
    const parent = { ...value.post, $type: "app.bsky.feed.defs#postView" as const, author, uri: `${value.post.uri}parent` };
    const quote = { $type: "app.bsky.embed.record#viewRecord" as const, author, uri: `${value.post.uri}quote`,
      cid: parent.cid, value: parent.record, indexedAt: parent.indexedAt };
    value.reply = { parent, root: parent };
    value.post.embed = { $type: "app.bsky.embed.record#view", record: quote };
    const opened: string[] = [];
    render(<SocialPostCard item={value} moderation={moderation} onOpen={() => opened.push(value.post.uri)} onOpenPost={post => opened.push(post.uri)} />);
    try {
      for (const label of ["Replying To", "Quoted Post"]) {
        const chip = screen.getByRole("link", { name: label + " Jules Test they/them" });
        expect(chip.textContent).toContain("Jules Test they/them");
        expect(chip.querySelector("strong")?.textContent).toBe("Jules Test");
        expect(chip.querySelector("[data-pronouns]")?.closest("strong")).toBeNull();
        expect(chip.textContent).not.toContain("@jules.test");
        expect(chip.querySelector('img[width="18"]')).not.toBeNull();
        fireEvent.click(chip);
      }
      expect(opened).toEqual([parent.uri, quote.uri]);
    } finally { cleanup(); }
  });
  it("labels record-only replies when feed metadata is missing", () => {
    const value = item();
    value.post.record = { ...value.post.record, reply: {
      parent: { uri: "at://did:plc:parent/app.bsky.feed.post/parent", cid: value.post.cid },
      root: { uri: "at://did:plc:parent/app.bsky.feed.post/root", cid: value.post.cid },
    } };
    const html = card(value);
    expect(html).not.toContain("Replying To an unavailable Post");
    expect(html).toContain("lucide-message-circle");
  });
  it("does not attribute ordinary feed posts to a like or quote", () => {
    const html = card(item());
    expect(html).not.toContain("lucide-heart");
    expect(html).not.toContain("lucide-quote");
    expect(html).not.toContain("Quoted Post");
    const nonPostRecord = card(item({ embed: {
      $type: "app.bsky.embed.record#view",
      record: { $type: "app.bsky.embed.record#viewRecord", uri: "at://did:plc:other/app.bsky.graph.list/abc", cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku", author, value: { $type: "app.bsky.graph.list", name: "A List" }, indexedAt: "2026-10-09T10:00:00.000Z" },
    } }));
    expect(nonPostRecord).not.toContain("lucide-quote");
  });
  it("omits blocked posts and withholds muted posts before images load", () => {
    const embed = {
      $type: "app.bsky.embed.images#view",
      images: [
        {
          thumb: "https://example.com/secret.jpg",
          fullsize: "https://example.com/full.jpg",
          alt: "Secret",
        },
      ],
    };
    expect(
      card(
        item({
          author: {
            ...author,
            viewer: {
              blocking: "at://did:plc:viewer/app.bsky.graph.block/abc",
            },
          },
          embed,
        }),
      ),
    ).toBe("");
    const html = card(
      item({ author: { ...author, viewer: { muted: true } }, embed }),
    );
    expect(html).toBe("");
    expect(html).not.toContain("secret.jpg");
    expect(html).not.toContain("Visible post");
  });
  it("withholds adult label media", () => {
    const html = card(
      item({
        labels: [
          {
            src: "did:plc:labeler",
            uri: "at://did:plc:other/app.bsky.feed.post/3abc",
            val: "porn",
            cts: "2026-10-09T10:00:00.000Z",
          },
        ],
        embed: {
          $type: "app.bsky.embed.images#view",
          images: [
            {
              thumb: "https://example.com/adult.jpg",
              fullsize: "https://example.com/full.jpg",
              alt: "Adult",
            },
          ],
        },
      }),
    );
    expect(html).not.toContain("adult.jpg");
  });
  it("moderates a quoted author independently", () => {
    const html = card(
      item({
        embed: {
          $type: "app.bsky.embed.record#view",
          record: {
            $type: "app.bsky.embed.record#viewRecord",
            uri: "at://did:plc:quoted/app.bsky.feed.post/abc",
            cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
            author: {
              did: "did:plc:quoted",
              handle: "quoted.test",
              pronouns: "quoted-private-pronouns",
              avatar: "https://example.com/private-avatar.png",
              viewer: { muted: true },
            },
            value: {
              $type: "app.bsky.feed.post",
              text: "Quoted secret",
              createdAt: "2026-10-09T10:00:00.000Z",
            },
            indexedAt: "2026-10-09T10:00:00.000Z",
            embeds: [
              {
                $type: "app.bsky.embed.images#view",
                images: [
                  {
                    thumb: "https://example.com/quoted.jpg",
                    fullsize: "https://example.com/quoted.jpg",
                    alt: "Quoted",
                  },
                ],
              },
            ],
          },
        },
      }),
    );
    expect(html).not.toContain("Quoted secret");
    expect(html).not.toContain("quoted.jpg");
    expect(html).not.toContain("quoted-private-pronouns");
    expect(html).not.toContain("private-avatar.png");
    expect(html).not.toContain("@quoted.test");
  });
  it("uses UTF-8 facets and refuses unsafe link protocols", () => {
    const record = {
      $type: "app.bsky.feed.post" as const,
      text: "🌎 visit",
      createdAt: "2026-10-09T10:00:00.000Z",
      facets: [
        {
          index: { byteStart: 5, byteEnd: 10 },
          features: [
            {
              $type: "app.bsky.richtext.facet#link",
              uri: "javascript:alert(1)",
            },
          ],
        },
      ],
    };
    const unsafe = renderToStaticMarkup(<SocialRichText record={record} />);
    expect(unsafe).toContain("🌎 ");
    expect(unsafe).toContain("visit");
    expect(unsafe).not.toContain("href=");
    record.facets[0].features[0].uri = "https://example.com/article";
    expect(renderToStaticMarkup(<SocialRichText record={record} />)).toContain(
      'href="https://example.com/article"',
    );
  });
  it("bounds external preview images and crops them to fill the card", () => {
    const html = card(item({
      embed: {
        $type: "app.bsky.embed.external#view",
        external: {
          uri: "https://example.com/article",
          title: "An Article",
          description: "Article preview",
          thumb: "https://example.com/preview.png",
        },
      },
    }));
    const element = document.createElement("div");
    element.innerHTML = html;
    const image = element.querySelector("img")!;
    expect(image.className).toContain("absolute inset-0 h-full w-full object-cover");
    expect(image.parentElement!.className).toContain("h-48");
    expect(image.parentElement!.className).toContain("sm:h-60");
  });
  it("rejects unsafe external embed and image URLs", () => {
    expect(
      card(
        item({
          embed: {
            $type: "app.bsky.embed.external#view",
            external: {
              uri: "javascript:alert(1)",
              title: "Unsafe",
              description: "Unsafe",
            },
          },
        }),
      ),
    ).not.toContain("Unsafe");
    expect(
      card(
        item({
          embed: {
            $type: "app.bsky.embed.images#view",
            images: [
              {
                thumb: "data:image/svg+xml,unsafe",
                fullsize: "https://example.com/photo.jpg",
                alt: "Unsafe",
              },
            ],
          },
        }),
      ),
    ).not.toContain("<img");
  });
  it("rejects malformed records without rendering them", () => {
    expect(card(item({ record: { $type: "app.bsky.feed.post" } }))).toContain(
      "Post unavailable.",
    );
  });
  it("does not expose malformed blocked posts or crash with muted words", () => {
    const prefs: ModerationOpts = {
      ...moderation,
      prefs: {
        ...moderation.prefs,
        mutedWords: [
          { value: "secret", targets: ["content"], actorTarget: "all" },
        ],
      },
    };
    expect(
      card(
        item({
          author: {
            ...author,
            viewer: {
              blocking: "at://did:plc:viewer/app.bsky.graph.block/abc",
            },
          },
          record: { $type: "app.bsky.feed.post" },
        }),
        prefs,
      ),
    ).toBe("");
    expect(
      card(item({ record: { $type: "app.bsky.feed.post" } }), prefs),
    ).toContain("Post unavailable.");
  });
  it("applies hidden posts and muted words", () => {
    const hidden = {
      ...moderation,
      prefs: { ...moderation.prefs, hiddenPosts: [item().post.uri] },
    };
    expect(card(item(), hidden)).not.toContain("Visible post");
    const muted: ModerationOpts = {
      ...moderation,
      prefs: {
        ...moderation.prefs,
        mutedWords: [
          { value: "Visible", targets: ["content"], actorTarget: "all" },
        ],
      },
    };
    expect(card(item(), muted)).not.toContain("Visible post");
  });
  it("preserves allowed quoted text and image alt text", () => {
    const html = card(
      item({
        embed: {
          $type: "app.bsky.embed.record#view",
          record: {
            $type: "app.bsky.embed.record#viewRecord",
            uri: "at://did:plc:quoted/app.bsky.feed.post/abc",
            cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
            author: { did: "did:plc:quoted", handle: "quoted.test" },
            value: {
              $type: "app.bsky.feed.post",
              text: "Allowed quote",
              createdAt: "2026-10-09T10:00:00.000Z",
            },
            indexedAt: "2026-10-09T10:00:00.000Z",
            embeds: [
              {
                $type: "app.bsky.embed.images#view",
                images: [
                  {
                    thumb: "https://example.com/quoted.jpg",
                    fullsize: "https://example.com/quoted.jpg",
                    alt: "A mountain at sunrise",
                  },
                ],
              },
            ],
          },
        },
      }),
    );
    expect(html).toContain("Allowed quote");
    expect(html).toContain("lucide-quote");
    expect(html.indexOf("Quoted Post")).toBeLessThan(html.indexOf("Open Profile: Other"));
    expect(html).toContain('alt="A mountain at sunrise"');
  });
  it("renders media quotes whose nested record view omits its optional type", () => {
    const embed = {
      $type: "app.bsky.embed.recordWithMedia#view" as const,
      media: { $type: "app.bsky.embed.images#view" as const, images: [{ thumb: "https://example.com/media.jpg", fullsize: "https://example.com/media.jpg", alt: "An outer gallery photo" }] },
      record: { record: {
        $type: "app.bsky.embed.record#viewRecord" as const,
        uri: "at://did:plc:quoted/app.bsky.feed.post/abc",
        cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
        author: { did: "did:plc:quoted", handle: "quoted.test" },
        value: { $type: "app.bsky.feed.post", text: "A quote beside its media", createdAt: "2026-10-09T10:00:00.000Z" },
        indexedAt: "2026-10-09T10:00:00.000Z",
      } },
    };
    const html = card(item({ embed }));
    expect(html).toContain("A quote beside its media");
    expect(html).toContain("lucide-quote");
    expect(html.indexOf("Quoted Post")).toBeLessThan(html.indexOf("Open Profile: Other"));
    expect(html).toContain('alt="An outer gallery photo"');
    expect(html).not.toContain("Attachment unavailable");
    const blocked = card(item({ embed: { ...embed, record: { record: { ...embed.record.record, author: { ...embed.record.record.author, viewer: { blocking: "at://did:plc:viewer/app.bsky.graph.block/abc" } } } } } }));
    expect(blocked).not.toContain("A quote beside its media");
    expect(blocked).not.toContain("media.jpg");
    expect(blocked).not.toContain("lucide-quote");
    const mediaWithheld = card(item({ embed, labels: [{ src: "did:plc:labeler", uri: item().post.uri, val: "porn", cts: "2026-10-09T10:00:00.000Z" }] }));
    expect(mediaWithheld).not.toContain("lucide-quote");
  });

  it("shares safe filtering for malformed records with the timeline", () => {
    const post = item({
      author: {
        ...author,
        viewer: { blocking: "at://did:plc:viewer/app.bsky.graph.block/abc" },
      },
      record: { $type: "app.bsky.feed.post" },
    }).post;
    expect(moderateSocialPost(post, moderation).ui("contentList").filter).toBe(
      true,
    );
    const hidden = {
      ...moderation,
      prefs: { ...moderation.prefs, hiddenPosts: [post.uri] },
    };
    expect(
      moderateSocialPost({ ...post, author }, hidden).ui("contentList").filter,
    ).toBe(true);
  });
});

it("only badges mutual relationships in the feed", () => {
  const followedBy = "at://did:plc:other/app.bsky.graph.follow/incoming";
  const following = "at://did:plc:viewer/app.bsky.graph.follow/outgoing";
  const mutual = card(item({ author: { ...author, viewer: { followedBy, following } } }));
  expect(mutual).toContain("Mutuals");
  expect(mutual).not.toContain("Follows You");
  for (const viewer of [{ followedBy }, { following }, {}]) {
    expect(card(item({ author: { ...author, viewer } }))).not.toMatch(/Mutuals|Follows You/);
  }
});

it("uses the chosen terminology in feed controls and badges while preserving the author's words", () => {
  const terms = spyOn(Terminology, "useSocialTerminology").mockReturnValue({
    ...socialTerms({ post: "Skeet", follower: "oomf", mutual: "moot" }),
    update: () => {},
  });
  try {
    const viewer = {
      followedBy: "at://did:plc:other/app.bsky.graph.follow/incoming",
      following: "at://did:plc:viewer/app.bsky.graph.follow/outgoing",
    };
    const html = card(item({
      author: { ...author, viewer, displayName: "Post Malone" },
      record: { $type: "app.bsky.feed.post", text: "Posts and Mutuals", createdAt: "2026-10-09T10:00:00.000Z" },
    }));
    expect(html).toContain('aria-label="Open Skeet"');
    expect(html).toContain(">moots<");
    expect(html).toContain("Post Malone");
    expect(html).toContain("Posts and Mutuals");
  } finally {
    terms.mockRestore();
  }
});
