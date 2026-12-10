import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { SocialPostCard } from "@/components/Social/SocialPostCard";
import { jsonToLex, type AppBskyFeedDefs, type AppBskyEmbedVideo, type ModerationOpts } from "@atproto/api";
import { SocialVideoCaptionTracks } from "@/components/Social/SocialVideoCaptionTracks";
import * as Profile from "@/lib/profileLinks";

const cid = "bafkreigh2akiscaildcv6ubnt36d2bk6bj3fx3xpq6xfj2vgtz3yqjv2zy";
const file = { $type: "blob", ref: { $link: cid }, size: 100, mimeType: "text/vtt" };
const did = "did:plc:abcdefghijklmnopqrstuvwx";
const restore: (() => void)[] = [];

afterEach(() => { cleanup(); restore.splice(0).reverse().forEach(fn => fn()); });

function simulateTrack(response: Response) {
  const list = new window.EventTarget();
  const track = { mode: "disabled" };
  for (const [obj, name, value] of [
    [window.HTMLTrackElement.prototype, "track", track],
    [window.HTMLMediaElement.prototype, "textTracks", list],
  ] as const) {
    const previous = Object.getOwnPropertyDescriptor(obj, name);
    Object.defineProperty(obj, name, { value, configurable: true });
    restore.push(() => { if (previous) Object.defineProperty(obj, name, previous); else Reflect.deleteProperty(obj, name); });
  }
  const resolve = spyOn(Profile, "resolveProfilePDS").mockResolvedValue(new URL("https://pds.example"));
  const request = spyOn(globalThis, "fetch").mockResolvedValue(response);
  const create = spyOn(URL, "createObjectURL").mockReturnValue("blob:https://example.com/captions");
  const revoke = spyOn(URL, "revokeObjectURL").mockImplementation(mock(() => {}));
  restore.push(() => resolve.mockRestore(), () => request.mockRestore(), () => create.mockRestore(), () => revoke.mockRestore());
  function select() { act(() => { track.mode = "hidden"; list.dispatchEvent(new window.Event("change")); }); }
  return { request, create, revoke, resolve, select };
}

describe("Bluesky record caption tracks", () => {
  it("preserves each post's own caption languages through quoted and record-with-media embeds", () => {
    const moderation: ModerationOpts = { userDid: "did:plc:viewer", prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
    const createdAt = "2026-10-09T10:00:00Z";
    const video = { $type: "app.bsky.embed.video#view" as const, playlist: "https://video.example/clip.mp4", cid };
    const embed = (lang: string) => ({ $type: "app.bsky.embed.video", video: jsonToLex({ ...file, mimeType: "video/mp4" }), captions: [{ lang, file: jsonToLex(file) }] });
    const quoteUri = `at://${did}/app.bsky.feed.post/quote`;
    const quote = {
      $type: "app.bsky.embed.record#viewRecord" as const, cid, uri: quoteUri, indexedAt: createdAt,
      author: { did, handle: "quoted.test" },
      value: { $type: "app.bsky.feed.post", createdAt, text: "Quoted film", embed: embed("fr") }, embeds: [video],
    };
    const owner = "did:plc:bcdefghijklmnopqrstuvwxy";
    const item: AppBskyFeedDefs.FeedViewPost = { post: {
      cid, uri: `at://${owner}/app.bsky.feed.post/wrapper`, indexedAt: createdAt, author: { did: owner, handle: "author.test" },
      record: { $type: "app.bsky.feed.post", createdAt, text: "Film and quote", embed: {
        $type: "app.bsky.embed.recordWithMedia", media: embed("en"), record: { record: { cid, uri: quoteUri } },
      } },
      embed: { $type: "app.bsky.embed.recordWithMedia#view", media: video, record: { record: quote } },
    } };
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<SocialPostCard item={item} moderation={moderation} />);
    expect([...root.querySelectorAll("video > track")].map(track => track.getAttribute("srclang"))).toEqual(["en", "fr"]);
  });

  it("accepts both SDK and saved JSON blobs and skips duplicate languages and non-WebVTT files", () => {
    const captions = [
      { lang: "en", file: jsonToLex(file) },
      { lang: "en", file },
      { lang: "fr", file },
      { lang: "es", file: { ...file, mimeType: "image/jpeg" } },
    ] as AppBskyEmbedVideo.Caption[];
    const { container } = render(<video><SocialVideoCaptionTracks authorDid={did} captions={captions} /></video>);
    expect([...container.querySelectorAll("track")].map(element => element.srclang)).toEqual(["en", "fr"]);
  });

  it("loads the selected language from its author's PDS on demand and releases the blob on unmount", async () => {
    const { request, create, revoke, resolve, select } = simulateTrack(new Response("WEBVTT\n\n00:00.000 --> 00:02.000\nA deer."));
    const captions = [{ lang: "en", file: jsonToLex(file) }] as AppBskyEmbedVideo.Caption[];
    const view = render(<video><SocialVideoCaptionTracks authorDid={did} captions={captions} /></video>);
    expect(resolve).not.toHaveBeenCalled();
    select();
    await waitFor(() => expect(view.container.querySelector("track")?.src).toBe("blob:https://example.com/captions"));
    expect(resolve.mock.calls[0]?.[0]).toBe(did);
    expect(String(request.mock.calls[0]?.[0])).toBe(`https://pds.example/xrpc/com.atproto.sync.getBlob?${new URLSearchParams({ did, cid })}`);
    expect(request.mock.calls[0]?.[1]?.credentials).toBe("omit");
    expect((create.mock.calls[0]?.[0] as Blob).type).toBe("text/vtt");
    view.unmount();
    expect(revoke).toHaveBeenCalledWith("blob:https://example.com/captions");
  });

  it("drops oversized streaming responses even when no content length is declared", async () => {
    const { select, create } = simulateTrack(new Response(new Uint8Array(20_001)));
    const captions = [{ lang: "en", file: jsonToLex(file) }] as AppBskyEmbedVideo.Caption[];
    const view = render(<video><SocialVideoCaptionTracks authorDid={did} captions={captions} /></video>);
    select();
    await waitFor(() => expect(view.container.querySelector("track")).toBeNull());
    expect(create).not.toHaveBeenCalled();
  });
});
