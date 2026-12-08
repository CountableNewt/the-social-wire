import { describe, expect, it } from "bun:test";
import { Lexicons } from "@atproto/lexicon";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");

function collectJsonFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJsonFiles(full));
    } else if (entry.name.endsWith(".json")) {
      files.push(full);
    }
  }
  return files;
}

describe("lexicon JSON schemas", () => {
  const files = collectJsonFiles(ROOT).filter(
    (f) => !f.endsWith("package.json")
  );

  it("includes expected Social Wire collections", () => {
    const ids = files.map((file) => JSON.parse(readFileSync(file, "utf8")).id);
    expect(ids).toContain("app.thesocialwire.folder");
    expect(ids).not.toContain("app.thesocialwire.wireFeedback");
    expect(ids).not.toContain("app.thesocialwire.entryReadState");
    expect(ids).toContain("link.latr.saved.external");
  });

  it("pins the Skyreader feed-list space to its singleton and TID subscription collection", () => {
    const space = JSON.parse(readFileSync(join(ROOT, "app/skyreader/space/subscriptions.json"), "utf8"));
    const subscription = JSON.parse(readFileSync(join(ROOT, "app/skyreader/feed/subscription.json"), "utf8"));
    expect(space.id).toBe("app.skyreader.space.subscriptions");
    expect(space.defs.main).toMatchObject({ type: "space", key: "literal:self", collections: [subscription.id] });
    expect(subscription.defs.main.key).toBe("tid");
  });

  it("stores account migration completion as a public singleton boolean", () => {
    const actor = JSON.parse(readFileSync(join(ROOT, "app/thesocialwire/actor.json"), "utf8"));
    expect(actor.defs.main.key).toBe("literal:self");
    const validator = new Lexicons([actor]);
    for (const spacesMigrationCompleted of [false, true]) {
      expect(() => validator.assertValidRecord(actor.id, { $type: actor.id, spacesMigrationCompleted })).not.toThrow();
    }
    expect(() => validator.assertValidRecord(actor.id, { $type: actor.id, spacesMigrationCompleted: "true" })).toThrow();
    expect(() => validator.assertValidRecord(actor.id, { $type: actor.id })).toThrow();
  });

  it("keeps Social and Podcasts visibility optional, boolean, and visible by default", () => {
    const schema = JSON.parse(readFileSync(join(ROOT, "app/thesocialwire/preferences.json"), "utf8"));
    const record = schema.defs.main.record;
    const lexicons = new Lexicons([schema]);
    const legacy = { $type: schema.id, createdAt: "2026-10-11T12:00:00Z", updatedAt: "2026-10-11T12:00:00Z" };
    expect(() => lexicons.assertValidRecord(schema.id, legacy)).not.toThrow();
    for (const field of ["showSocial", "showPodcasts"]) {
      expect(record.required).not.toContain(field);
      expect(record.properties[field].default).toBe(true);
      for (const visible of [true, false]) {
        expect(() => lexicons.assertValidRecord(schema.id, { ...legacy, [field]: visible })).not.toThrow();
      }
      expect(() => lexicons.assertValidRecord(schema.id, { ...legacy, [field]: "false" })).toThrow();
    }
  });

  it("stores only non-sensitive Semble destination metadata", () => {
    const schema = JSON.parse(
      readFileSync(join(ROOT, "app/thesocialwire/preferences.json"), "utf8")
    );
    const record = schema.defs.main.record.properties;
    expect(record.readLaterService.knownValues).toContain("semble");
    expect(record.readLaterConnections.properties.semble.ref).toBe(
      "#sembleConnection"
    );
    expect(schema.defs.sembleConnection.required).toEqual([
      "collectionUri",
      "collectionName",
      "connectedAt",
    ]);
    expect(schema.defs.sembleConnection.properties).not.toHaveProperty("apiKey");
    expect(schema.defs.sembleConnection.properties).not.toHaveProperty("token");
  });

  it("adds optional discovery feed visibility without changing legacy feed preferences", () => {
    const schema = JSON.parse(
      readFileSync(join(ROOT, "app/thesocialwire/preferences.json"), "utf8")
    );
    const record = schema.defs.main.record;
    for (const field of ["showWire", "showCircle"]) {
      expect(record.properties[field].type).toBe("boolean");
      expect(record.required).not.toContain(field);
      expect(record.properties[field].description).toContain("Defaults to true when absent");
    }
    expect(record.properties.visibleFeeds.items.knownValues).toEqual([
      "readLater",
      "archive",
      "subscribed",
      "following",
    ]);
    expect(record.properties.feedsWithUnreadCounts.items.knownValues).toEqual(
      record.properties.visibleFeeds.items.knownValues
    );

    const lexicons = new Lexicons([schema]);
    const legacyRecord = {
      $type: schema.id,
      createdAt: "2026-09-08T12:00:00Z",
      updatedAt: "2026-09-08T12:00:00Z",
      visibleFeeds: ["subscribed"],
    };
    expect(() => lexicons.assertValidRecord(schema.id, legacyRecord)).not.toThrow();
    for (const showWire of [true, false]) {
      for (const showCircle of [true, false]) {
        expect(() => lexicons.assertValidRecord(schema.id, {
          ...legacyRecord, showWire, showCircle,
        })).not.toThrow();
      }
    }
    for (const field of ["showWire", "showCircle"]) {
      expect(() => lexicons.assertValidRecord(schema.id, {
        ...legacyRecord, [field]: "false",
      })).toThrow();
    }
  });

  for (const file of files) {
    it(`parses ${file.replace(ROOT + "/", "")}`, () => {
      const raw = readFileSync(file, "utf8");
      const json = JSON.parse(raw) as {
        lexicon?: number;
        id?: string;
        defs?: Record<string, unknown>;
      };
      expect(json.lexicon).toBe(1);
      expect(json.id).toBeTruthy();
      expect(json.defs).toBeTruthy();
      expect(relative(ROOT, file)).toBe(`${json.id!.replaceAll(".", "/")}.json`);
    });
  }
});
