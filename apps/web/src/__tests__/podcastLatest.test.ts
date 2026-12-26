import { expect, test } from "bun:test";
import { latestPage } from "@/lib/podcasts/latest";
import type { PodcastEpisode } from "@/lib/podcasts/types";

function episode(id: string, date: string): PodcastEpisode {
  return { id, title: id, showId: id[0]!, publishedAt: date, chapters: [], transcripts: [], audioUrl: "https://example.test/audio" };
}

test("Latest respects time zones and holds older shows until the next page of a frequent show", async () => {
  const calls: string[] = [];
  const signal = new AbortController().signal;
  const load = async (key: string, cursor?: string) => {
    calls.push(key + (cursor ?? ""));
    if (key === "b") return { episodes: [episode("b1", "2026-12-01T11:00:00+01:00"), episode("b2", "invalid")] };
    if (cursor) return { episodes: [episode("a2", "2026-12-01T10:30:00Z")] };
    return { episodes: [episode("a1", "2026-12-01T11:00:00Z")], cursor: "next" };
  };
  const first = await latestPage([{ key: "a" }, { key: "b" }], load, signal);
  expect(first.entries.map(row => row.episode.id)).toEqual(["a1"]);
  const rest = await latestPage(first.next!, load, signal);
  expect(rest.entries.map(row => row.episode.id)).toEqual(["a2", "b1", "b2"]);
  expect(rest.next).toBeUndefined();
  expect(calls).toEqual(["a", "b", "anext"]);
});

test("Latest retains healthy feeds when a source fails and paginates the buffer without extra requests", async () => {
  const signal = new AbortController().signal;
  const page = await latestPage([{ key: "a" }, { key: "b" }], async key => {
    if (key === "a") throw new Error("offline");
    return { episodes: Array.from({ length: 31 }, (_, index) => episode("b" + index, new Date(index * 1000).toISOString())) };
  }, signal);
  expect(page.failed).toEqual(["a"]);
  expect(page.entries).toHaveLength(30);
  expect(page.entries[0]?.episode.id).toBe("b30");
  const rest = await latestPage(page.next!, async () => { throw new Error("unexpected fetch"); }, signal);
  expect(rest.entries[0]?.episode.id).toBe("b0");
  expect(rest.next).toBeUndefined();
});

test("Latest previews healthy shows before a slow publisher finishes and reorders on completion", async () => {
  const slow = Promise.withResolvers<{ episodes: PodcastEpisode[] }>();
  const preview = Promise.withResolvers<string[]>();
  const result = latestPage([{ key: "slow" }, { key: "fast" }], async key =>
    key === "slow" ? slow.promise : { episodes: [episode("fast", "2026-12-01T00:00:00Z")] },
    new AbortController().signal, entries => preview.resolve(entries.map(entry => entry.key)));
  expect(await preview.promise).toEqual(["fast"]);
  slow.resolve({ episodes: [episode("slow", "2026-12-02T00:00:00Z")] });
  expect((await result).entries.map(entry => entry.key)).toEqual(["slow", "fast"]);
});
