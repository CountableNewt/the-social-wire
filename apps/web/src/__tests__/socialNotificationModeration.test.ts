import { describe, expect, it } from "bun:test";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import type { SocialNotification } from "@/lib/blueskySocialDiscoveryClient";
import { moderateSocialNotification } from "@/lib/socialNotificationModeration";

const viewer = "did:plc:viewer";
const moderation: ModerationOpts = { userDid: viewer, prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
const author = (did: string) => ({ did, handle: `${did.slice(8)}.test` });
const reply = (did: string): SocialNotification => ({
  uri: `at://${did}/app.bsky.feed.post/reply`, cid: "bafyreia", author: author(did), reason: "reply",
  record: { $type: "app.bsky.feed.post", text: "Hello", createdAt: "2026-10-10T00:00:00Z" }, isRead: false, indexedAt: "2026-10-10T00:00:00Z",
});
const postFor = (notification: SocialNotification, embed?: AppBskyFeedDefs.PostView["embed"]): AppBskyFeedDefs.PostView => ({
  uri: notification.uri, cid: "bafyreia", author: { did: notification.author.did, handle: notification.author.handle, viewer: notification.author.viewer }, record: notification.record, indexedAt: notification.indexedAt, embed,
});

describe("social notification moderation", () => {
  it("renders unlabeled notifications inline without a warning", () => {
    const notification = reply("did:plc:friend");
    const result = moderateSocialNotification(notification, new Map([[notification.uri, postFor(notification)]]), new Set(), moderation);
    expect(result).toMatchObject({ visible: true, warning: { blur: false, noOverride: false } });
    expect(result.item?.post.uri).toBe(notification.uri);
  });

  it("keeps warned notifications visible behind a warning instead of removing them", () => {
    const base = reply("did:plc:warned");
    const labeler = "did:plc:labeler";
    const notification = { ...base, labels: [{ src: labeler, uri: base.uri, val: "!warn", cts: "2026-10-10T00:00:00Z" }] };
    const result = moderateSocialNotification(notification, new Map([[notification.uri, postFor(notification)]]), new Set(), { ...moderation, prefs: { ...moderation.prefs, labelers: [{ did: labeler, labels: {} }] } });
    expect(result.visible).toBe(true);
    expect(result.warning.blur).toBe(true);
  });

  it("covers interactions with a withheld quoted source and links out instead of rendering inline", () => {
    const notification = reply("did:plc:friend");
    const blockedQuote = { $type: "app.bsky.embed.record#view", record: { $type: "app.bsky.embed.record#viewBlocked", uri: "at://did:plc:blocked/app.bsky.feed.post/one", blocked: true, author: { did: "did:plc:blocked" } } };
    const result = moderateSocialNotification(notification, new Map([[notification.uri, postFor(notification, blockedQuote)]]), new Set(), moderation);
    expect(result).toMatchObject({ visible: true, warning: { blur: true }, item: undefined });
  });

  it("still removes notifications that moderation filters outright", () => {
    const notification = { ...reply("did:plc:muted"), author: { ...author("did:plc:muted"), viewer: { muted: true } } };
    expect(moderateSocialNotification(notification, new Map(), new Set(), moderation).visible).toBe(false);
  });
});
