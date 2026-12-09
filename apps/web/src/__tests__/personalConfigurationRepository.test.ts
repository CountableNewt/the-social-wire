import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { Agent } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { PersonalSpaceClient, PERSONAL_SPACE_TYPE } from "@/lib/personalSpaceClient";
import { personalConfigurationRepository, preparePersonalConfiguration } from "@/lib/personalConfigurationRepository";
import * as Spaces from "@/lib/personalSpaceClient";

const collection = "app.thesocialwire.readStateChunk", viewer = "did:plc:alice";
type Row = { uri: string; cid: string; value: Record<string, unknown> };
const restores: (() => void)[] = [];
afterEach(() => { restores.splice(0).reverse().forEach(restore => restore()); });
function fixture() {
  const publicRows = new Map<string, Row>(), privateRows = new Map<string, Row>(), calls: string[] = [];
  let counter = 0, failDelete = false, failSecondPage = false;
  const session = (did = viewer, scope?: () => string) => ({ did,
    getTokenInfo: mock(async () => { throw new Error("Client must not inspect migration grants"); }),
    fetchHandler: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://pds.example"), method = url.pathname.split("/").at(-1)!;
      const params = init?.body ? JSON.parse(String(init.body)) : Object.fromEntries(url.searchParams);
      const key = `${params.repo}/${params.collection}/${params.rkey}`, space = `at:space/${did}/${PERSONAL_SPACE_TYPE}/self`;
      calls.push(`${method}:${params.collection ?? ""}:${params.rkey ?? ""}:${params.cursor ?? ""}`);
      const failure = (error: string, status = 400) => Response.json({ error }, { status });
      if (method === "com.atproto.space.getSpace") return Response.json({ space, policy: { $type: "com.atproto.personalspace.policy" } });
      if (params.repo !== did) throw new Error("Cross-account repository request");
      if (method === "com.atproto.repo.listRecords") {
        if (params.cursor && failSecondPage) throw new Error("Interrupted enumeration");
        const rows = [...publicRows.entries()].filter(([key]) => key.startsWith(`${did}/${params.collection}/`)).map(([, row]) => row);
        const start = Number(params.cursor ?? 0);
        return Response.json({ records: rows.slice(start, start + 1), ...(start + 1 < rows.length ? { cursor: `${start + 1}` } : {}) });
      }
      if (method === "com.atproto.space.listRecords") {
        const records = [...privateRows.entries()].filter(([key]) => key.startsWith(`${did}/${params.collection}/`))
          .map(([key, row]) => ({ ...row, collection: params.collection, rkey: key.split("/").at(-1) }));
        return Response.json({ records });
      }
      if (method === "com.atproto.repo.getRecord") return publicRows.has(key) ? Response.json(publicRows.get(key)) : failure("RecordNotFound");
      if (method === "com.atproto.space.getRecord") return privateRows.has(key) ? Response.json(privateRows.get(key)) : failure("RecordNotFound");
      if (method === "com.atproto.space.createRecord" || method === "com.atproto.space.putRecord") {
        if (method.endsWith("createRecord") && privateRows.has(key)) return failure("RecordAlreadyExists");
        const row = { uri: `${space}/${did}/${params.collection}/${params.rkey}`, cid: `private-${++counter}`, value: params.record };
        privateRows.set(key, row); return Response.json({ uri: row.uri, cid: row.cid });
      }
      if (method === "com.atproto.repo.deleteRecord") {
        if (scope && !scope().split(/\s+/).includes(`repo:${params.collection}?action=delete`)) return failure("InsufficientScope", 403);
        if (failDelete) throw new Error("Interrupted source deletion");
        if (params.swapRecord !== publicRows.get(key)?.cid) return failure("InvalidSwap", 409);
        publicRows.delete(key); return Response.json({});
      }
      if (method === "com.atproto.space.deleteRecord") { privateRows.delete(key); return Response.json({}); }
      throw new Error(`Unexpected ${method}`);
    },
  } as unknown as OAuthSession);
  const add = (key: string, name: string, did = viewer, type = collection) => {
    const row = { uri: `at://${did}/${type}/${key}`, cid: `legacy-${key}`, value: { $type: type, name, createdAt: "2026-12-04T00:00:00Z" } };
    publicRows.set(`${did}/${type}/${key}`, row); return row;
  };
  return { publicRows, privateRows, calls, session, add, interruptDelete: (fail: boolean) => { failDelete = fail; }, interruptPage: (fail = true) => { failSecondPage = fail; } };
}

test("collection migration finishes enumeration before verified conditional source deletion", async () => {
  const f = fixture(); f.add("one", "One"); f.add("two", "Two");
  const client = new PersonalSpaceClient(f.session()); await client.migrateCollection(collection);
  expect(f.publicRows.size).toBe(0); expect(f.privateRows.size).toBe(2);
  const firstWrite = f.calls.findIndex(call => call.startsWith("com.atproto.space.createRecord"));
  const lastPage = f.calls.findLastIndex(call => call.startsWith("com.atproto.repo.listRecords"));
  expect(lastPage).toBeLessThan(firstWrite);
});

test("incomplete enumeration never starts destructive migration", async () => {
  const f = fixture(); f.add("one", "One"); f.add("two", "Two"); f.interruptPage();
  await expect(new PersonalSpaceClient(f.session()).migrateCollection(collection)).rejects.toThrow("Interrupted enumeration");
  expect(f.privateRows.size).toBe(0); expect(f.publicRows.size).toBe(2);
});

test("interrupted deletion resumes without overwriting an existing private destination", async () => {
  const f = fixture(), old = f.add("one", "Old"); f.interruptDelete(true);
  const client = new PersonalSpaceClient(f.session());
  await expect(client.migrateCollection(collection)).rejects.toThrow("Interrupted source deletion");
  const key = `${viewer}/${collection}/one`, privateRow = f.privateRows.get(key)!;
  f.privateRows.set(key, { ...privateRow, cid: "edited-private", value: { ...privateRow.value, name: "Edited Privately" } });
  f.interruptDelete(false); await client.migrateCollection(collection);
  expect(f.privateRows.get(key)?.value.name).toBe("Edited Privately"); expect(f.publicRows.size).toBe(0);
  const archive = [...f.privateRows.values()].find(row => row.value.$type === "app.thesocialwire.migrationRecord");
  expect(archive?.value.source).toEqual({ uri: old.uri, cid: old.cid }); expect(archive?.value.value).toEqual(old.value);
});

test("the migration primitive refuses excluded folders even when called directly", async () => {
  const f = fixture();
  await expect(new PersonalSpaceClient(f.session()).migrateCollection("app.thesocialwire.folder")).rejects.toThrow("cannot be copied");
  expect(f.calls).toHaveLength(0);
});

test("per-viewer migration never reads or writes a different account's configuration", async () => {
  const f = fixture(), other = "did:plc:bob"; f.add("one", "Alice"); f.add("one", "Bob", other);
  await new PersonalSpaceClient(f.session()).migrateCollection(collection);
  expect(f.privateRows.get(`${viewer}/${collection}/one`)?.value.name).toBe("Alice");
  expect(f.privateRows.has(`${other}/${collection}/one`)).toBe(false); expect(f.publicRows.get(`${other}/${collection}/one`)?.value.name).toBe("Bob");
});

test("public folders stay public, and a historical private folder is edited in place", async () => {
  const collection = "app.thesocialwire.folder";
  const f = fixture(), published = f.add("one", "Public", viewer, collection), session = f.session(), client = new PersonalSpaceClient(session);
  const selected = spyOn(Spaces, "personalSpaceClient").mockReturnValue(client); restores.push(() => selected.mockRestore());
  const privateValue = { $type: collection, name: "Private" };
  await client.createRecord(collection, "private", privateValue);
  const getRecord = mock(async ({ rkey }: { rkey: string }) => {
    if (rkey !== "one") throw Object.assign(new Error("Not found"), { error: "RecordNotFound" });
    return { success: true, headers: {}, data: published };
  });
  const putRecord = mock(async () => ({})), createRecord = mock(async () => ({}));
  const repository = personalConfigurationRepository(session, { getRecord, putRecord, createRecord } as unknown as Agent["api"]["com"]["atproto"]["repo"]);
  expect((await repository.getRecord({ repo: viewer, collection, rkey: "one" })).data.uri).toBe(published.uri);
  expect((await repository.getRecord({ repo: viewer, collection, rkey: "private" })).data.value).toEqual(privateValue);
  await repository.putRecord({ repo: viewer, collection, rkey: "private", record: { ...privateValue, name: "Edited" } });
  expect(putRecord).not.toHaveBeenCalled();
  await repository.createRecord({ repo: viewer, collection, record: privateValue });
  expect(createRecord).toHaveBeenCalledTimes(1);
  expect(f.publicRows.size).toBe(1);
  expect(f.calls.some(call => call.includes("com.atproto.repo.deleteRecord"))).toBe(false);
  await expect(repository.listRecords({ repo: "did:plc:bob", collection })).rejects.toThrow("different account");
});

test("gateway delegation does not enumerate or migrate folders and subscriptions", async () => {
  const f = fixture(), session = f.session(), client = new PersonalSpaceClient(session);
  const selected = spyOn(Spaces, "personalSpaceClient").mockReturnValue(client);
  restores.push(() => selected.mockRestore());
  spyOn(client, "getDelegationToken").mockResolvedValue("delegation");
  f.add("one", "One");
  expect(await preparePersonalConfiguration(session)).toBe("delegation");
  expect(f.calls.some(call => call.includes("listRecords") || call.includes("deleteRecord"))).toBe(false);
  expect(f.publicRows.size).toBe(1);
});

test("mixed configuration pages retain private-only folders and prefer the public copy of a duplicate", async () => {
  const collection = "app.thesocialwire.folder", f = fixture(), session = f.session(), client = Spaces.personalSpaceClient(session);
  const shared = f.add("shared", "Public Name", viewer, collection);
  await client.createRecord(collection, "shared", { $type: collection, name: "Old Private Name" });
  await client.createRecord(collection, "private", { $type: collection, name: "Private Folder" });
  const publicRepo = {
    listRecords: async () => ({ success: true, headers: {}, data: { records: [shared] } }),
    getRecord: async ({ rkey }: { rkey: string }) => {
      if (rkey === "shared") return { success: true, headers: {}, data: shared };
      throw Object.assign(new Error("Not found"), { error: "RecordNotFound" });
    },
  } as unknown as Agent["api"]["com"]["atproto"]["repo"];
  const repo = personalConfigurationRepository(session, publicRepo);
  const first = await repo.listRecords({ repo: viewer, collection, limit: 100 });
  expect(first.data.records).toEqual([shared]);
  const historical = await repo.listRecords({ repo: viewer, collection, cursor: first.data.cursor, limit: 100 });
  expect(historical.data.records.map(row => row.value.name)).toEqual(["Private Folder"]);
  expect(historical.data.cursor).toBeUndefined();
  expect(f.publicRows.size).toBe(1); expect(f.privateRows.size).toBe(2);
});

test("mixed configuration pagination deduplicates against listed public keys without N+1 getRecord calls", async () => {
  const collection = "site.standard.graph.subscription", f = fixture(), session = f.session(), client = Spaces.personalSpaceClient(session);
  const shared = f.add("shared", "Public Sub", viewer, collection);
  await client.createRecord(collection, "shared", { $type: collection, publication: "at://did:plc:pub/site.standard.publication/shared" });
  for (let i = 0; i < 20; i++) {
    await client.createRecord(collection, `priv-${i}`, { $type: collection, publication: `at://did:plc:pub/site.standard.publication/p${i}` });
  }
  const getRecord = mock(async () => { throw new Error("unexpected per-record public lookup"); });
  const publicRepo = {
    listRecords: async () => ({ success: true, headers: {}, data: { records: [shared] } }),
    getRecord,
  } as unknown as Agent["api"]["com"]["atproto"]["repo"];
  const repo = personalConfigurationRepository(session, publicRepo);
  const first = await repo.listRecords({ repo: viewer, collection, limit: 100 });
  const second = await repo.listRecords({ repo: viewer, collection, cursor: first.data.cursor, limit: 100 });
  expect(first.data.records).toHaveLength(1);
  expect(second.data.records).toHaveLength(20);
  expect(second.data.cursor).toBeUndefined();
  expect(getRecord).not.toHaveBeenCalled();
});

test("empty public repo lists private configuration directly without N+1 getRecord calls", async () => {
  const collection = "app.thesocialwire.publicationPrefs", f = fixture(), session = f.session(), client = Spaces.personalSpaceClient(session);
  for (let i = 0; i < 15; i++) {
    await client.createRecord(collection, `pref-${i}`, { $type: collection, publicationId: `pub-${i}` });
  }
  const getRecord = mock(async () => { throw new Error("unexpected per-record public lookup"); });
  const publicRepo = {
    listRecords: async () => ({ success: true, headers: {}, data: { records: [] } }),
    getRecord,
  } as unknown as Agent["api"]["com"]["atproto"]["repo"];
  const repo = personalConfigurationRepository(session, publicRepo);
  const page = await repo.listRecords({ repo: viewer, collection, limit: 100 });
  expect(page.data.records).toHaveLength(15);
  expect(page.data.cursor).toBeUndefined();
  expect(getRecord).not.toHaveBeenCalled();
});
