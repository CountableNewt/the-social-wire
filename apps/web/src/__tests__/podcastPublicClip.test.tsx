import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import PodcastClipPage, { generateMetadata } from "@/app/clips/[did]/[rkey]/page";
import { loadPublicClip } from "@/lib/podcasts/publicClip";

const uri = "at://did:plc:author/app.thesocialwire.podcast.clip/3kclip";
const clip = {
  uri, authorDid: "did:plc:author", title: "A Great Moment", showTitle: "Fixture Radio", episodeTitle: "Episode One",
  audioUrl: "https://pds.example/xrpc/com.atproto.sync.getBlob?did=did%3Aplc%3Aauthor&cid=bafy", audioMimeType: "audio/mp4",
  startMs: 61_000, endMs: 91_000, createdAt: "2026-12-01T00:00:00Z", transcript: ["Hello there."],
};

beforeAll(() => {
  for (const name of ["HTMLElement", "Element", "Node"] as const) Object.defineProperty(globalThis, name, { configurable: true, value: window[name] });
});
afterEach(() => { cleanup(); mock.restore(); });

test("rejects malformed identifiers without a request", async () => {
  const fetcher = spyOn(globalThis, "fetch");
  expect(await loadPublicClip("not-a-did", "x")).toBeNull();
  expect(await loadPublicClip("did:plc:author", "..")).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

test("accepts only the requested clip with HTTPS audio", async () => {
  spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ clip: { ...clip, uri: "at://did:plc:other/app.thesocialwire.podcast.clip/3kclip" } }));
  expect(await loadPublicClip("did:plc:author", "3kclip")).toBeNull();
});

test("renders the share page with metadata, audio and transcript", async () => {
  spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ clip })) as unknown as typeof fetch);
  const params = Promise.resolve({ did: "did%3Aplc%3Aauthor", rkey: "3kclip" });
  const metadata = await generateMetadata({ params });
  expect(metadata.title).toBe("A Great Moment");
  render(await PodcastClipPage({ params }));
  expect(screen.getByRole("heading", { name: "A Great Moment" })).toBeDefined();
  expect(screen.getByText(/From 1:01 · 0:30/)).toBeDefined();
  expect(screen.getByText("Hello there.")).toBeDefined();
});
