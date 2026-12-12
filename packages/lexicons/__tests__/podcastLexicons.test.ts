import { describe, expect, it } from "bun:test";
import { BlobRef, Lexicons } from "@atproto/lexicon";
import { CID } from "multiformats/cid";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(import.meta.dir, "../app/thesocialwire/podcast");
const read = (name: string) => JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8"));
const all = readdirSync(DIR).filter(file => file.endsWith(".json")).map(file => JSON.parse(readFileSync(join(DIR, file), "utf8")));
const lexicons = new Lexicons(all);

describe("podcast lexicons", () => {
  it("parse together and expose only catalog methods, never a media proxy or server state", () => {
    const methods = all.filter(doc => ["query", "procedure"].includes(doc.defs.main?.type)).map(doc => doc.id.split(".").at(-1)).sort();
    expect(methods).toEqual(["findPodcasts", "getChapters", "getClipSource", "getEpisodes", "getPublicClip", "getTranscript", "putSubscriptions", "resolvePrivateShow", "resolveShow"]);
  });

  it("keeps listener state in personal Space collections", () => {
    const space = JSON.parse(readFileSync(join(import.meta.dir, "../app/thesocialwire/personal.json"), "utf8"));
    for (const name of ["subscription", "progress", "settings"]) {
      expect(space.defs.main.collections).toContain(`app.thesocialwire.podcast.${name}`);
    }
    expect(space.defs.main.collections).not.toContain("app.thesocialwire.podcast.clip");
  });

  it("validates progress in integer milliseconds", () => {
    const id = "app.thesocialwire.podcast.progress";
    const record = { $type: id, episodeId: "podcast:episode", showId: "podcast:show", positionMs: 61_500, durationMs: 3_600_000, completed: false, updatedAt: "2026-12-09T12:00:00Z" };
    expect(() => lexicons.assertValidRecord(id, record)).not.toThrow();
    expect(() => lexicons.assertValidRecord(id, { ...record, positionMs: 1.5 })).toThrow();
    expect(() => lexicons.assertValidRecord(id, { ...record, positionMs: -1 })).toThrow();
  });

  it("bounds playback settings and the Up Next queue", () => {
    const id = "app.thesocialwire.podcast.settings";
    const record = { $type: id, playbackRate: 150, skipSilence: true, queue: [{ episodeId: "e", showId: "s" }], updatedAt: "2026-12-09T12:00:00Z" };
    expect(read("settings").defs.main.key).toBe("literal:self");
    expect(() => lexicons.assertValidRecord(id, record)).not.toThrow();
    expect(() => lexicons.assertValidRecord(id, { ...record, playbackRate: 400 })).toThrow();
    expect(() => lexicons.assertValidRecord(id, { ...record, queue: Array.from({ length: 201 }, () => ({ episodeId: "e", showId: "s" })) })).toThrow();
  });

  it("publishes clips with an audio blob and integer source-timeline milliseconds", () => {
    const id = "app.thesocialwire.podcast.clip";
    const cid = CID.parse("bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy");
    const audio = new BlobRef(cid, "audio/mp4", 120_000);
    const record = { $type: id, show: { title: "Show" }, episode: { title: "Episode" }, startMs: 1_000, endMs: 31_000, title: "A Moment", audio, createdAt: "2026-12-09T12:00:00Z" };
    expect(read("clip").defs.main.key).toBe("tid");
    expect(() => lexicons.assertValidRecord(id, record)).not.toThrow();
    expect(() => lexicons.assertValidRecord(id, { ...record, startMs: 1.5 })).toThrow();
    expect(read("clip").defs.main.record.properties.audio.accept).toEqual(["audio/mp4", "audio/mpeg", "audio/aac"]);
    expect(read("clip").defs.main.record.properties).not.toHaveProperty("viewerDid");
  });

  it("stores private feed URLs only in the Space subscription record", () => {
    expect(read("subscription").defs.main.record.properties.kind.knownValues).toEqual(["public", "private"]);
    expect(read("clip").defs.main.record.properties.show.properties.feedUrl.description).toContain("Public feeds only");
  });
});
