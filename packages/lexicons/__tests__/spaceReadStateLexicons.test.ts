import { expect, test } from "bun:test";
import { Lexicons } from "@atproto/lexicon";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../app/thesocialwire");
const documents = ["readStateDefs", "readStateJournal", "readStateJournalShard"].map(name =>
  JSON.parse(readFileSync(join(root, `${name}.json`), "utf8")));
const lexicons = new Lexicons(documents);
const fixture = JSON.parse(readFileSync(join(import.meta.dir, "../../read-state/fixtures/space-journal.json"), "utf8"));

test("Space journal schemas validate the shared TS/Go wire fixture", () => {
  for (const record of fixture.records) expect(() => lexicons.assertValidRecord(record.value.$type, record.value)).not.toThrow();
  expect(documents[1].defs.main.key).toBe("any");
  expect(documents[2].defs.main.key).toBe("any");
});

test("Space journal allocations require positive bounded logical clocks and counters", () => {
  const value = fixture.records.find((record: any) => record.value.$type === "app.thesocialwire.readStateJournal" && record.value.kind === "action").value;
  for (const field of ["lamport", "counter"]) for (const invalid of [0, -1, 9_007_199_254_740_992]) {
    expect(() => lexicons.assertValidRecord(value.$type, { ...value, order: { ...value.order, [field]: invalid } })).toThrow();
  }
});

test("Space journal shards bound fragments and retain explicit unread intents", () => {
  const value = fixture.records.find((record: any) => record.value.$type === "app.thesocialwire.readStateJournalShard" && record.value.kind === "action" && record.value.parts[0].state === "unread").value;
  expect(() => lexicons.assertValidRecord(value.$type, value)).not.toThrow();
  expect(() => lexicons.assertValidRecord(value.$type, { ...value, index: 4096 })).toThrow();
  expect(() => lexicons.assertValidRecord(value.$type, { ...value, parts: Array.from({ length: 129 }, () => value.parts[0]) })).toThrow();
  expect(() => lexicons.assertValidRecord(value.$type, { ...value, parts: [{ ...value.parts[0], subjectUris: Array.from({ length: 257 }, (_, index) => `at://article/${index}`) }] })).toThrow();
});

test("Space migration procedures require a bounded request-scoped delegation credential", () => {
  for (const name of ["beginSpaceReadState", "confirmSpaceReadState"]) {
    const schema = JSON.parse(readFileSync(join(root, `appview/${name}.json`), "utf8")).defs.main;
    expect(schema.type).toBe("procedure");
    expect(schema.input.schema.required).toEqual(["delegationToken"]);
    expect(schema.input.schema.properties.delegationToken.maxLength).toBe(32768);
    expect(schema.output.schema.properties.storage.enum).toContain("space");
    expect(schema.output.schema.properties.spaceUri.maxLength).toBeGreaterThanOrEqual(2048);
    expect(schema.output.schema.properties.spaceUri.maxLength).toBeLessThanOrEqual(4096);
  }
});

test("private migration archives support durable intentional deletion markers", () => {
  const archive = JSON.parse(readFileSync(join(root, "migrationRecord.json"), "utf8"));
  const strongRef = { lexicon: 1, id: "com.atproto.repo.strongRef", defs: { main: { type: "object", required: ["uri", "cid"], properties: {
    uri: { type: "string", format: "at-uri" }, cid: { type: "string", format: "cid" },
  } } } };
  const validator = new Lexicons([strongRef, archive]);
  const value = { $type: archive.id, source: { uri: "at://did:plc:alice/app.thesocialwire.folder/one", cid: fixture.records[0].cid },
    value: { $type: "app.thesocialwire.folder", name: "Retired Folder" }, deleted: true };
  expect(() => validator.assertValidRecord(archive.id, value)).not.toThrow();
  expect(() => validator.assertValidRecord(archive.id, { ...value, deleted: "true" })).toThrow();
});
