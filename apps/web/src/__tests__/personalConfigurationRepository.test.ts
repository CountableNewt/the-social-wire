import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { Agent } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { PersonalSpaceClient, PERSONAL_SPACE_TYPE } from "@/lib/personalSpaceClient";
import { personalConfigurationRepository, preparePersonalConfiguration } from "@/lib/personalConfigurationRepository";
import * as Spaces from "@/lib/personalSpaceClient";

const collection = "app.thesocialwire.folder", viewer = "did:plc:alice";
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
  const add = (key: string, name: string, did = viewer) => {
    const row = { uri: `at://${did}/${collection}/${key}`, cid: `legacy-${key}`, value: { $type: collection, name, createdAt: "2026-12-04T00:00:00Z" } };
    publicRows.set(`${did}/${collection}/${key}`, row); return row;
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

test("missing cleanup grant keeps deletion tombstones so another session cannot resurrect configuration", async () => {
  const f = fixture(); f.add("one", "One"); let scope = "atproto";
  const session = f.session(viewer, () => scope), client = new PersonalSpaceClient(session);
  await client.migrateCollection(collection);
  expect(client.pendingCleanupCollections.has(collection)).toBe(true); expect(f.publicRows.size).toBe(1);
  await client.deleteRecord(collection, "one");
  expect(f.privateRows.has(`${viewer}/${collection}/one`)).toBe(false);
  const next = new PersonalSpaceClient(f.session(viewer, () => scope)); await next.migrateCollection(collection);
  expect(f.privateRows.has(`${viewer}/${collection}/one`)).toBe(false);
  expect(await next.getMigratedRecord(collection, "one")).toBeNull();
  scope = `atproto repo:${collection}?action=delete`; await next.migrateCollection(collection);
  expect(f.publicRows.size).toBe(0); expect(next.pendingCleanupCollections.has(collection)).toBe(false);
  expect(session.getTokenInfo).not.toHaveBeenCalled();
});

test("per-viewer migration never reads or writes a different account's configuration", async () => {
  const f = fixture(), other = "did:plc:bob"; f.add("one", "Alice"); f.add("one", "Bob", other);
  await new PersonalSpaceClient(f.session()).migrateCollection(collection);
  expect(f.privateRows.get(`${viewer}/${collection}/one`)?.value.name).toBe("Alice");
  expect(f.privateRows.has(`${other}/${collection}/one`)).toBe(false); expect(f.publicRows.get(`${other}/${collection}/one`)?.value.name).toBe("Bob");
});

test("portable repository routes configuration privately while leaving public publishing direct", async () => {
  const f = fixture(); f.add("one", "Folder"); const session = f.session(), client = new PersonalSpaceClient(session);
  const selected = spyOn(Spaces, "personalSpaceClient").mockReturnValue(client); restores.push(() => selected.mockRestore());
  const publicGet = mock(async () => ({ success: true, headers: {}, data: { uri: "public-post" } }));
  const publicRepo = { getRecord: publicGet } as unknown as Agent["api"]["com"]["atproto"]["repo"];
  const repository = personalConfigurationRepository(session, publicRepo);
  const privateRecord = await repository.getRecord({ repo: viewer, collection, rkey: "one" });
  expect(privateRecord.data.uri).toContain(`at:space/${viewer}/`); expect(publicGet).not.toHaveBeenCalled();
  await repository.getRecord({ repo: viewer, collection: "app.bsky.feed.post", rkey: "post" }); expect(publicGet).toHaveBeenCalledTimes(1);
  await expect(repository.listRecords({ repo: "did:plc:bob", collection })).rejects.toThrow("different account");
});

test("explicitly recreated private configuration wins over an old deletion marker", async () => {
  const f = fixture(); f.add("one", "Original");
  const session = f.session(viewer, () => "atproto"), client = new PersonalSpaceClient(session);
  await client.migrateCollection(collection); await client.deleteRecord(collection, "one");
  await client.createRecord(collection, "one", { $type: collection, name: "Recreated" });
  const next = new PersonalSpaceClient(f.session(viewer, () => "atproto"));
  expect((await next.getMigratedRecord<Record<string, unknown>>(collection, "one"))?.value.name).toBe("Recreated");
  expect(f.privateRows.get(`${viewer}/${collection}/one`)?.value.name).toBe("Recreated");
});

test("configuration progress counts completed collections and pauses at an interrupted collection", async () => {
  const f = fixture(), session = f.session(), client = new PersonalSpaceClient(session);
  const selected = spyOn(Spaces, "personalSpaceClient").mockReturnValue(client);
  restores.push(() => selected.mockRestore());
  const token = spyOn(client, "getDelegationToken").mockResolvedValue("delegation");
  const progress = mock((completed: number, total: number) => [completed, total]);
  f.add("one", "One"); f.add("two", "Two"); f.interruptPage();
  const total = Spaces.PERSONAL_CONFIGURATION_COLLECTIONS.length;
  await expect(preparePersonalConfiguration(session, progress)).rejects.toThrow("Interrupted enumeration");
  expect(progress.mock.calls).toEqual([[0, total]]);
  expect(token).not.toHaveBeenCalled();
  progress.mockClear(); f.interruptPage(false);
  expect(await preparePersonalConfiguration(session, progress)).toBe("delegation");
  expect(progress.mock.calls).toEqual(Array.from({ length: total + 1 }, (_, index) => [index, total]));
});

test("workspace reads reuse a verified copy when only public cleanup is pending", async () => {
  const f = fixture(), session = f.session(viewer, () => "atproto"), client = new PersonalSpaceClient(session);
  const selected = spyOn(Spaces, "personalSpaceClient").mockReturnValue(client);
  restores.push(() => selected.mockRestore());
  f.add("one", "One");
  const repository = personalConfigurationRepository(session, {} as Agent["api"]["com"]["atproto"]["repo"]);
  await repository.getRecord({ repo: viewer, collection, rkey: "one" });
  expect(client.pendingCleanupCollections.has(collection)).toBe(true);
  f.calls.length = 0;
  await repository.getRecord({ repo: viewer, collection, rkey: "one" });
  expect(f.calls).toEqual([`com.atproto.space.getRecord:${collection}:one:`]);
});
