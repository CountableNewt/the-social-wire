import { afterEach, expect, it, spyOn } from "bun:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { Toaster } from "@/components/shared/Toaster";
import { PodcastOpmlSettings } from "@/components/Podcasts/PodcastOpmlSettings";
import * as Auth from "@/hooks/useAuth";
import { parseOpmlFeeds } from "@/lib/opmlImport";
import * as Catalog from "@/lib/podcasts/catalogClient";
import * as Space from "@/lib/podcasts/spaceState";
import { importPodcastOpml, parsePodcastOpml, podcastExportFeeds, podcastOpmlXml } from "@/lib/podcasts/opml";

const session = { did: "did:plc:listener" } as unknown as OAuthSession;
const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).forEach(fn => fn()); });

const xml = `<opml><body><outline text="Podcasts">
  <outline xmlUrl="http://Radio.example/feed" title="A &amp; B" />
  <outline xmlUrl="https://radio.example/feed#extra" />
  <outline xmlUrl="https://other.example/feed" />
  <outline xmlUrl="https://radio.example/extra?token=secret" title="Members" />
  <outline xmlUrl="file:///invalid" />
</outline></body></opml>`;

it("round trips nested subscriptions, preserving explicit privacy and omitting sensitive links by default", () => {
  const { feeds, invalid, duplicates } = parsePodcastOpml(xml);
  expect([duplicates, invalid]).toEqual([1, 1]);
  expect(feeds.map(feed => feed.privateFeed)).toEqual([false, false, true]);
  const outlines = podcastExportFeeds([
    ...feeds.map(feed => ({ feedUrl: feed.url, title: feed.title, kind: "public" as const })),
    { feedUrl: feeds[1]!.url, title: "Private", kind: "private" },
    { feedUrl: "at://did:plc:test/collection/show", title: "Native", kind: "public" },
  ]);
  const exported = podcastOpmlXml(outlines);
  expect(exported).not.toContain("secret");
  expect(exported).not.toContain("Private");
  expect(parsePodcastOpml(exported).feeds).toEqual([{ url: "https://radio.example/feed", title: "A & B", privateFeed: false }]);
  expect(parsePodcastOpml(podcastOpmlXml(outlines, true)).feeds).toEqual(outlines);
  expect(parseOpmlFeeds(podcastOpmlXml(outlines, true))).toHaveLength(1);
});

function setup() {
  const page = { show: { id: "radio", sourceKind: "rss" as const, title: "Radio", hosts: [] }, episodes: [] };
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session, getOAuthSession: () => session } as unknown as ReturnType<typeof Auth.useAuth>);
  const resolve = spyOn(Catalog, "resolvePodcast").mockResolvedValue(page);
  const privateResolve = spyOn(Catalog, "resolvePrivatePodcast").mockResolvedValue(page);
  const list = spyOn(Space, "listPodcastSubscriptions").mockResolvedValue([]);
  const save = spyOn(Space, "savePodcastSubscription").mockImplementation(async (_, input) => ({ ...input, $type: Space.PODCAST_SUBSCRIPTION, createdAt: "now", rkey: "key" }));
  for (const spy of [auth, resolve, privateResolve, save, list]) restores.push(() => spy.mockRestore());
  return { resolve, privateResolve, save, list, page };
}

it("reviews before writing, keeps private feeds opt-in and retries only failed shows", async () => {
  const { resolve, privateResolve, save } = setup();
  resolve.mockRejectedValueOnce(new Error("sensitive URL"));
  const view = render(<QueryClientProvider client={new QueryClient()}><Toaster /><PodcastOpmlSettings /></QueryClientProvider>);
  await view.findByText("Export OPML (0)");
  const input = view.getByLabelText("Podcast OPML File");
  await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(input, { target: { files: [{size: xml.length, text: async () => xml}] } });
  await view.findByText("Import Selected (2)");
  expect(resolve).not.toHaveBeenCalled();
  fireEvent.click(view.getByText("Members"));
  fireEvent.click(view.getByText("Import Selected (3)"));
  await view.findByText("2 imported · 0 already subscribed · 1 failed");
  expect(view.container.textContent).not.toContain("secret");
  expect(view.container.textContent).not.toContain("sensitive URL");
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(privateResolve).toHaveBeenCalledTimes(1);
  expect(save.mock.calls.map(call => call[1].kind)).toEqual(["public", "private"]);
  expect(view.getByText("Import Selected (1)")).toBeTruthy();
  fireEvent.click(view.getByText("Import Selected (1)"));
  const complete = await view.findByRole("group", { name: "Import Complete" });
  expect(complete.textContent).toContain("1 imported · 0 already subscribed · 0 failed");
  expect(view.container.textContent).not.toContain("imported ·");
});

it("skips aliases and checks session ownership after resolving a feed", async () => {
  const { resolve, save, page } = setup();
  const options = { session, isCurrent: () => true, signal: new AbortController().signal, onProgress: () => {}, feeds: parsePodcastOpml(xml).feeds.slice(0, 2) };
  expect((await importPodcastOpml(options)).skipped).toBe(1);
  let current = true;
  resolve.mockImplementationOnce(async () => { current = false; return page; });
  await expect(importPodcastOpml({ ...options, isCurrent: () => current })).rejects.toThrow("account changed");
  expect(save).toHaveBeenCalledTimes(1);
});

it("stops at rate limits and retains all unfinished feeds for retry", async () => {
  const { save, privateResolve } = setup();
  save.mockRejectedValueOnce({ status: 429 });
  const feeds = parsePodcastOpml(xml).feeds;
  const result = await importPodcastOpml({ session, isCurrent: () => true, signal: new AbortController().signal, onProgress: () => {}, feeds });
  expect(result.rateLimited).toBe(true);
  expect(result.failed.size).toBe(feeds.length);
  expect(privateResolve).not.toHaveBeenCalled();
});
