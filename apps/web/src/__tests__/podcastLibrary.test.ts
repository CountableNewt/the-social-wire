import { afterEach, describe, expect, it } from "bun:test";
import { parseChapter, parseEpisode, parseShow } from "@/lib/podcasts/catalogClient";
import { validateClipRange } from "@/lib/podcasts/clipRender";
import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";
import { SilenceDetector, silenceAt } from "@/lib/podcasts/silence";
import { normalizeSettings, podcastRecordKey, subscriptionKeySource } from "@/lib/podcasts/spaceState";
import { formatPodcastTime, parsePodcastTime } from "@/lib/podcasts/time";

const configured = process.env.NEXT_PUBLIC_PODCASTS_ENABLED;
afterEach(() => {
  if (configured === undefined) delete process.env.NEXT_PUBLIC_PODCASTS_ENABLED;
  else process.env.NEXT_PUBLIC_PODCASTS_ENABLED = configured;
});

describe("podcast feature flag", () => {
  it("honors an explicit setting", () => {
    process.env.NEXT_PUBLIC_PODCASTS_ENABLED = "false";
    expect(podcastsEnabled()).toBe(false);
    process.env.NEXT_PUBLIC_PODCASTS_ENABLED = "true";
    expect(podcastsEnabled()).toBe(true);
  });
});

describe("podcast record keys", () => {
  it("are lowercase unpadded base32 SHA-256 digests shared with iOS", async () => {
    const key = await podcastRecordKey("episode:abc");
    expect(key).toMatch(/^[a-z2-7]{52}$/);
    expect(await podcastRecordKey("episode:abc")).toBe(key);
    expect(await podcastRecordKey("episode:abd")).not.toBe(key);
    // SHA-256("") = e3b0c442…; its base32 starts with "4oymiquy".
    expect((await podcastRecordKey("")).slice(0, 8)).toBe("4oymiquy");
  });

  it("key public shows by catalog ID and private feeds by URL", () => {
    expect(subscriptionKeySource({ kind: "public", showId: "podcast:1", feedUrl: "https://a.example/feed" })).toBe("show|podcast:1");
    expect(subscriptionKeySource({ kind: "private", feedUrl: "https://a.example/feed?token=x" })).toBe("private|https://a.example/feed?token=x");
  });
});

describe("podcast settings", () => {
  it("clamps playback rate, skip intervals and queue length", () => {
    const settings = normalizeSettings({ playbackRate: 900, skipForwardSeconds: 1, skipBackSeconds: 20, skipSilence: true, queue: Array.from({ length: 250 }, (_, index) => ({ episodeId: `e${index}`, showId: "s" })) });
    expect(settings.playbackRate).toBe(300);
    expect(settings.skipForwardSeconds).toBe(30);
    expect(settings.skipBackSeconds).toBe(20);
    expect(settings.skipSilence).toBe(true);
    expect(settings.queue).toHaveLength(200);
    expect(normalizeSettings(undefined).playbackRate).toBe(100);
  });
});

describe("catalog parsing", () => {
  it("keeps valid episodes and drops non-HTTP audio", () => {
    const episode = parseEpisode({ id: "e", showId: "s", title: "T", publishedAt: "2026-12-01T00:00:00Z", audioUrl: "https://cdn.example/a.mp3", durationSeconds: 61.5, chapters: [{ startSeconds: 0, title: "Intro" }, { title: "bad" }], transcripts: [{ url: "https://cdn.example/a.vtt", type: "text/vtt" }] });
    expect(episode?.durationSeconds).toBe(61.5);
    expect(episode?.chapters).toHaveLength(1);
    expect(episode?.transcripts).toHaveLength(1);
    expect(parseEpisode({ id: "e", showId: "s", title: "T", publishedAt: "x", audioUrl: "javascript:alert(1)" })).toBeNull();
    expect(parseChapter({ startSeconds: -1, title: "x" })).toBeNull();
  });

  it("parses shows and marks private ones", () => {
    expect(parseShow({ id: "private-podcast:show:x", title: "P", sourceKind: "private-rss", visibility: "private", hosts: [] })?.visibility).toBe("private");
    expect(parseShow({ id: "x", title: "P", sourceKind: "video", hosts: [] })).toBeNull();
  });
});

describe("time helpers", () => {
  it("round-trips player times", () => {
    expect(formatPodcastTime(3723)).toBe("1:02:03");
    expect(formatPodcastTime(65)).toBe("1:05");
    expect(parsePodcastTime("1:02:03")).toBe(3723);
    expect(parsePodcastTime("12:30")).toBe(750);
    expect(parsePodcastTime("90")).toBe(90);
    expect(parsePodcastTime("1:75")).toBeNull();
  });
});

describe("clip ranges", () => {
  it("require one second to ten minutes inside the episode", () => {
    expect(validateClipRange({ startSeconds: 10, endSeconds: 40 }, 100)).toBeNull();
    expect(validateClipRange({ startSeconds: 10, endSeconds: 10.5 })).toContain("At Least");
    expect(validateClipRange({ startSeconds: 0, endSeconds: 601 })).toContain("Ten Minutes");
    expect(validateClipRange({ startSeconds: 90, endSeconds: 120 }, 100)).toContain("After The Episode");
  });
});

describe("silence detection", () => {
  const rate = 1000;
  const block = (seconds: number, amplitude: number) => {
    const samples = new Float32Array(seconds * rate);
    for (let index = 0; index < samples.length; index++) samples[index] = amplitude * Math.sin(index / 3);
    return samples;
  };

  it("finds padded pauses longer than 0.35 seconds and ignores short ones", () => {
    const detector = new SilenceDetector();
    let time = 0;
    for (const [seconds, amplitude] of [[1, 0.5], [1, 0], [1, 0.5], [0.2, 0], [1, 0.5]] as const) {
      const samples = block(seconds, amplitude);
      detector.push([samples], rate, time);
      time += seconds;
    }
    const intervals = detector.finish();
    expect(intervals).toHaveLength(1);
    expect(intervals[0]!.start).toBeCloseTo(1.1, 1);
    expect(intervals[0]!.end).toBeCloseTo(1.9, 1);
    expect(silenceAt(intervals, 1.5)).toEqual(intervals[0]);
    expect(silenceAt(intervals, 2.5)).toBeUndefined();
  });
});
