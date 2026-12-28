import { afterAll, afterEach, beforeAll, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { interpretLabelValueDefinition, type AppBskyFeedDefs } from "@atproto/api";
import { SocialPostCard } from "@/components/Social/SocialPostCard";
import type { SocialModerationOpts } from "@/lib/socialModerationTypes";
import { SHINY_POST_LABEL_VALUE, SHINY_POSTS_LABELER_DID, shinyPostLabel } from "@/lib/socialPostLabels";

const browserGlobals = [
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "getComputedStyle",
] as const;
const originalBrowserGlobals = browserGlobals.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);
beforeAll(() => {
  Object.defineProperty(globalThis, "requestAnimationFrame", {
    configurable: true,
    value: (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), 0),
  });
  Object.defineProperty(globalThis, "cancelAnimationFrame", {
    configurable: true,
    value: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: window.getComputedStyle.bind(window),
  });
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 10));
  for (const [name, descriptor] of originalBrowserGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

afterEach(() => {
  cleanup();
});

const otherLabelerDid = "did:plc:otherlabeler";
const shinyDefinition = interpretLabelValueDefinition({
  identifier: SHINY_POST_LABEL_VALUE,
  severity: "inform",
  blurs: "none",
  defaultSetting: "warn",
  locales: [{ lang: "en", name: "Shiny!", description: "This post is a full-odds shiny!" }],
}, SHINY_POSTS_LABELER_DID);

const extraDefinition = interpretLabelValueDefinition({
  identifier: "artwork",
  severity: "inform",
  blurs: "none",
  defaultSetting: "warn",
  locales: [{ lang: "en", name: "Artwork", description: "Original artwork." }],
}, otherLabelerDid);

const postUri = "at://did:plc:author/app.bsky.feed.post/3shiny";

function makeModeration(overrides: Partial<SocialModerationOpts> = {}): SocialModerationOpts {
  return {
    userDid: "did:plc:viewer",
    prefs: {
      adultContentEnabled: false,
      labels: {},
      labelers: [
        { did: SHINY_POSTS_LABELER_DID, labels: {} },
        { did: otherLabelerDid, labels: {} },
      ],
      mutedWords: [],
      hiddenPosts: [],
    },
    labelDefs: {
      [SHINY_POSTS_LABELER_DID]: [shinyDefinition],
      [otherLabelerDid]: [extraDefinition],
    },
    labelerProfiles: {
      [SHINY_POSTS_LABELER_DID]: { displayName: "Shiny Posts!", handle: "shiny.example" },
    },
    ...overrides,
  };
}

function makePost(overrides: Partial<AppBskyFeedDefs.PostView> = {}): AppBskyFeedDefs.PostView {
  return {
    uri: postUri,
    cid: "bafyreishiny",
    author: { did: "did:plc:author", handle: "author.test", displayName: "Mina" },
    indexedAt: "2026-12-27T12:00:00Z",
    record: { $type: "app.bsky.feed.post", text: "Full-odds roll!", createdAt: "2026-12-27T12:00:00Z" },
    labels: [
      { src: SHINY_POSTS_LABELER_DID, uri: postUri, val: SHINY_POST_LABEL_VALUE, cts: "2026-12-27T12:00:01Z" },
    ],
    ...overrides,
  };
}

describe("SocialShinyPostFolio", () => {
  it("wraps posts with an active Shiny Posts! label in the vivid folio and keeps corner sparkles", async () => {
    const onOpen = mock(() => undefined);
    const post = makePost({
      labels: [
        { src: SHINY_POSTS_LABELER_DID, uri: postUri, val: SHINY_POST_LABEL_VALUE, cts: "2026-12-27T12:00:01Z" },
        { src: otherLabelerDid, uri: postUri, val: "artwork", cts: "2026-12-27T12:00:02Z" },
      ],
    });
    const { container } = render(
      <SocialPostCard item={{ post }} moderation={makeModeration()} onOpen={onOpen} />,
    );

    const folio = container.querySelector('[data-shiny-post="true"]');
    expect(folio).toBeTruthy();
    expect(container.querySelector("[data-shiny-corner-sparkles]")).toBeTruthy();
    expect(screen.getByText("Shiny!")).toBeTruthy();
    expect(screen.getByText("· 1 in 8,192")).toBeTruthy();
    // Other labels still render inline, while the duplicate Shiny! pill is omitted from the inner row.
    expect(screen.getByRole("button", { name: "Artwork" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Shiny!" })).toBeNull();

    // Clicking the Shiny Posts! pill opens the shared Post Labels dialog without opening the post.
    fireEvent.click(screen.getByRole("button", { name: "Shiny Posts!" }));
    const dialog = await screen.findByRole("dialog", { name: "Post Labels" });
    expect(onOpen).not.toHaveBeenCalled();
    expect(within(dialog).getByText("This post is a full-odds shiny!")).toBeTruthy();
    expect(within(dialog).getByText("Original artwork.")).toBeTruthy();
  });

  it("ignores shiny labels when unsubscribed, negated, from another labeler, or on the author profile", () => {
    const post = makePost();
    const unsubscribed = makeModeration({
      prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] },
    });
    expect(shinyPostLabel(post, unsubscribed)).toBeUndefined();

    const negated = makePost({
      labels: [
        { src: SHINY_POSTS_LABELER_DID, uri: postUri, val: SHINY_POST_LABEL_VALUE, cts: "2026-12-27T12:00:01Z" },
        { src: SHINY_POSTS_LABELER_DID, uri: postUri, val: SHINY_POST_LABEL_VALUE, cts: "2026-12-27T12:05:00Z", neg: true },
      ],
    });
    expect(shinyPostLabel(negated, makeModeration())).toBeUndefined();

    const wrongSource = makePost({
      labels: [{ src: otherLabelerDid, uri: postUri, val: SHINY_POST_LABEL_VALUE, cts: "2026-12-27T12:00:01Z" }],
    });
    expect(shinyPostLabel(wrongSource, makeModeration())).toBeUndefined();

    const authorOnly = makePost({
      labels: [],
      author: {
        did: "did:plc:author",
        handle: "author.test",
        labels: [{ src: SHINY_POSTS_LABELER_DID, uri: "did:plc:author", val: SHINY_POST_LABEL_VALUE, cts: "2026-12-27T12:00:01Z" }],
      },
    });
    expect(shinyPostLabel(authorOnly, makeModeration())).toBeUndefined();

    const { container } = render(<SocialPostCard item={{ post: negated }} moderation={makeModeration()} />);
    expect(container.querySelector('[data-shiny-post="true"]')).toBeNull();
  });

  it("tracks pointer movement on the folio and resets on pointer leave", () => {
    const { container } = render(
      <SocialPostCard item={{ post: makePost() }} moderation={makeModeration()} />,
    );
    const rim = container.querySelector<HTMLDivElement>(".shiny-folio-rim")!;
    const frame = container.querySelector<HTMLDivElement>(".shiny-folio-frame")!;
    frame.getBoundingClientRect = () => ({
      left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}),
    });

    fireEvent.pointerMove(frame, { clientX: 100, clientY: 50 });
    expect(frame.style.getPropertyValue("--mx")).toBe("50.0%");
    expect(frame.style.getPropertyValue("--my")).toBe("50.0%");
    expect(rim.style.getPropertyValue("--foil-angle")).toBe("95.0deg");

    fireEvent.pointerLeave(frame);
    expect(frame.style.getPropertyValue("--mx")).toBe("82.0%");
    expect(frame.style.getPropertyValue("--my")).toBe("16.0%");
  });
});
