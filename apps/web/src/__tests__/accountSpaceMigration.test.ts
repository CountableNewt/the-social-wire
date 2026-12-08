import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { checkAccountSpaceMigration, migrateAccountSpace } from "@/lib/accountSpaceMigration";
import { publicMigrationCollections } from "@/lib/accountSpaceCollections";
import { personalSpaceClient } from "@/lib/personalSpaceClient";
import * as Legacy from "@/lib/articles/articleDraftLegacyClient";
import * as Storage from "@/lib/articles/articleDraftStorage";
import * as Private from "@/lib/privateContentMigration";
import { PDSReadStateGateway } from "@/lib/pdsReadStateGateway";

const did = "did:plc:viewer", collection = "app.thesocialwire.actor", signal = new AbortController().signal;
const pref = "app.thesocialwire.preferences", revision = "app.thesocialwire.scheduleRevision";
afterEach(() => mock.restore());

function fixture(completed?: boolean) {
  const rows = new Map<string, Record<string, unknown>>(), privateRows = new Map<string, Record<string, unknown>>();
  const actorKey = collection + "/self";
  if (completed !== undefined) rows.set(actorKey, { $type: collection, spacesMigrationCompleted: completed, other: "preserve" });
  const space = `at:space/${did}/app.thesocialwire.personal/self`, calls: string[] = [], listed: string[] = [];
  let head = 1, invalidateCommit = false, supported = true, denyDelete = false;
  const session = { did, fetchHandler: async (path: string, init?: RequestInit) => {
    const url = new URL(path, "https://pds.test"), method = url.pathname.slice(6);
    const fields = init?.body ? JSON.parse(String(init.body)) : Object.fromEntries(url.searchParams);
    const key = fields.collection + "/" + fields.rkey;
    const failure = (error: string, status = 400) => Response.json({ error }, { status });
    calls.push(method);
    if (method === "com.atproto.sync.getLatestCommit") return Response.json({ cid: "repo-" + head, rev: "r" + head });
    if (method === "com.atproto.space.getDelegationToken") return Response.json({ token: "private-token" });
    if (method === "com.atproto.space.getSpace") return supported ? Response.json({ space, policy: { $type: "com.atproto.personalspace.policy" } }) : failure("MethodNotImplemented", 501);
    const isPrivate = method.startsWith("com.atproto.space."), source = isPrivate ? privateRows : rows;
    const record = (key: string) => ({ uri: isPrivate ? space + "/" + did + "/" + key : "at://" + did + "/" + key,
      cid: "cid-" + key, rkey: key.split("/")[1], collection: fields.collection, value: source.get(key) });
    if (method.endsWith(".getRecord")) return source.has(key) ? Response.json(record(key)) : failure("RecordNotFound");
    if (method.endsWith(".listRecords")) {
      listed.push(fields.collection);
      const result = [...source.keys()].filter(key => key.startsWith(fields.collection + "/"));
      const start = Number(fields.cursor ?? 0), end = start + Number(fields.limit);
      return Response.json({ records: result.slice(start, end).map(record), ...(end < result.length && { cursor: String(end) }) });
    }
    if (method.endsWith(".createRecord") || method.endsWith(".putRecord")) {
      if (fields.record.spacesMigrationCompleted === true) {
        expect(fields.swapRecord).toBe("cid-" + key);
        expect(fields.swapCommit).toBe("repo-" + head);
        if (invalidateCommit) return failure("InvalidSwap", 409);
      }
      if (method.endsWith(".createRecord") && source.has(key)) return failure("RecordAlreadyExists");
      source.set(key, fields.record);
      if (!isPrivate) head++;
      return Response.json(record(key));
    }
    if (method === "com.atproto.repo.deleteRecord") {
      if (denyDelete) return failure("InsufficientScope", 403);
      expect(fields.swapRecord).toBe("cid-" + key);
      rows.delete(key); head++;
      return Response.json({});
    }
    throw new Error("Unexpected " + method);
  } } as unknown as OAuthSession;
  return { rows, privateRows, session, calls, listed, actor: () => rows.get(actorKey),
    unsupported: () => { supported = false; }, conflict: () => { invalidateCommit = true; }, refuseDelete: () => { denyDelete = true; } };
}
function verifiedSources() {
  const legacy = spyOn(Legacy, "hasLegacyArticleDrafts").mockResolvedValue(false);
  spyOn(Storage, "browserDraftsToImport").mockResolvedValue([]);
  spyOn(PDSReadStateGateway.prototype, "status").mockResolvedValue({ authority: "pds", storage: "space", migrationState: "verified", spaceUri: `at:space/${did}/app.thesocialwire.personal/self` } as Awaited<ReturnType<PDSReadStateGateway["status"]>>);
  return legacy;
}
test("a completed actor is the only request on login", async () => {
  const f = fixture(true);
  expect(await checkAccountSpaceMigration(f.session, signal)).toEqual({ state: "ready" });
  expect(f.calls).toEqual(["com.atproto.repo.getRecord"]);
});
test("an unsupported PDS receives a pending actor and still admits login", async () => {
  const f = fixture(); f.unsupported();
  expect(await checkAccountSpaceMigration(f.session, signal)).toEqual({ state: "unsupported" });
  expect(f.actor()?.spacesMigrationCompleted).toBe(false);
  expect(f.listed).toHaveLength(0);
});
test("partial public migration cannot infer completion from existing private records", async () => {
  const f = fixture(false);
  f.rows.set(pref + "/self", { $type: pref }); f.privateRows.set(pref + "/self", { $type: pref });
  expect(await checkAccountSpaceMigration(f.session, signal)).toEqual({ state: "pending", publicCollections: [pref] });
  expect(f.listed).toEqual([...publicMigrationCollections]);
});
test("existing private data with a clean public inventory sets the actor marker, ignoring calendar revisions", async () => {
  verifiedSources();
  const f = fixture(false);
  f.rows.set(revision + "/one", { $type: revision, collection: "community.lexicon.calendar.event" });
  f.privateRows.set(pref + "/self", { $type: pref });
  expect(await checkAccountSpaceMigration(f.session, signal)).toEqual({ state: "ready" });
  expect(f.actor()).toEqual({ $type: collection, spacesMigrationCompleted: true, other: "preserve" });
  expect(f.listed.some(collection => /folder|subscription|calendar\.event|listSave/.test(collection))).toBe(false);
  expect(f.rows.has(revision + "/one")).toBe(true);
});
test("unimported AppView drafts and concurrent repo writes prevent inferred completion", async () => {
  const legacy = verifiedSources(); legacy.mockResolvedValue(true);
  const f = fixture(false); f.privateRows.set(pref + "/self", { $type: pref });
  expect(await checkAccountSpaceMigration(f.session, signal)).toEqual({ state: "pending", publicCollections: [] });
  legacy.mockResolvedValue(false); f.conflict();
  await expect(checkAccountSpaceMigration(f.session, signal)).rejects.toThrow("account record changed");
  expect(f.actor()?.spacesMigrationCompleted).toBe(false);
});
test("browser-only drafts prevent inferred completion until this owner's independent private readback", async () => {
  verifiedSources();
  spyOn(Storage, "browserDraftsToImport").mockResolvedValue(["local-only"]);
  const f = fixture(false); f.privateRows.set(pref + "/self", { $type: pref });
  expect(await checkAccountSpaceMigration(f.session, signal)).toEqual({ state: "pending", publicCollections: [] });
  expect(f.actor()?.spacesMigrationCompleted).toBe(false);
});

test("a fresh empty account is initialized once, including private content and read history", async () => {
  const f = fixture();
  expect(await checkAccountSpaceMigration(f.session, signal)).toEqual({ state: "pending", publicCollections: [] });
  const verified = { verified: true, message: "Verified" };
  spyOn(Private, "verifyPrivateContent").mockImplementation(async (_session, _accounts, _signal, _guard, emit) => emit({ did, drafts: verified, schedules: verified }));
  const history = mock(async () => {});
  await migrateAccountSpace(f.session, [], signal, () => {}, history);
  expect(history).toHaveBeenCalledTimes(1);
  expect(f.actor()?.spacesMigrationCompleted).toBe(true);
});
test("denied deletion leaves verified copies and a pending actor for a retry", async () => {
  const f = fixture(false), history = mock(async () => {});
  f.rows.set(pref + "/self", { $type: pref }); f.refuseDelete();
  await expect(migrateAccountSpace(f.session, [pref], signal, () => {}, history)).rejects.toThrow("cleanup");
  expect(f.rows.has(pref + "/self")).toBe(true);
  expect(f.privateRows.has(pref + "/self")).toBe(true);
  expect(f.actor()?.spacesMigrationCompleted).toBe(false);
  expect(history).not.toHaveBeenCalled();
});

test("a full migration canonicalizes legacy preference keys and confirms historical marks before setting the actor", async () => {
  const f = fixture(false), oldPref = "com.thesocialwire.preferences", mark = "com.thesocialwire.entryReadState";
  f.rows.set(oldPref + "/old-key", { $type: oldPref, color: "blue" });
  f.rows.set(mark + "/first", { $type: mark, subjectUri: "at://did:plc:writer/site.standard.document/post", readAt: "2026-10-01T00:00:00Z" });
  f.rows.set(revision + "/hold", { $type: revision, collection: "community.lexicon.calendar.event" });
  f.rows.set(revision + "/schedule", { $type: revision, collection: "at.skej.schedule" });
  const confirm = spyOn(PDSReadStateGateway.prototype, "confirmSpace").mockImplementation(async () => {
    expect(f.privateRows.has(mark + "/first")).toBe(true);
    expect(f.actor()?.spacesMigrationCompleted).toBe(false);
    return { authority: "pds", storage: "space", migrationState: "verified", spaceUri: `at:space/${did}/app.thesocialwire.personal/self` } as Awaited<ReturnType<PDSReadStateGateway["confirmSpace"]>>;
  });
  const verified = { verified: true, message: "Verified" };
  spyOn(Private, "verifyPrivateContent").mockImplementation(async (_session, _accounts, _signal, _guard, emit) => emit({ did, drafts: verified, schedules: verified }));
  await migrateAccountSpace(f.session, [oldPref, mark, revision], signal, () => {}, async () => {});
  expect(confirm).toHaveBeenCalledWith("private-token", true);
  expect(f.privateRows.get(pref + "/self")).toEqual({ $type: pref, color: "blue" });
  expect(f.privateRows.has(revision + "/hold")).toBe(false);
  expect(f.rows.has(revision + "/hold")).toBe(true);
  expect(f.rows.has(revision + "/schedule")).toBe(false);
  expect(f.actor()?.spacesMigrationCompleted).toBe(true);
});

test("a resumed migration reports historical verification while the gateway is pending and leaves the actor pending on failure", async () => {
  const f = fixture(false), mark = "app.thesocialwire.entryReadState";
  f.privateRows.set(mark + "/existing", { $type: mark });
  const labels: string[] = [];
  spyOn(PDSReadStateGateway.prototype, "confirmSpace").mockImplementation(async () => {
    expect(labels.at(-1)).toBe("Verifying historical read marks…");
    expect(f.actor()?.spacesMigrationCompleted).toBe(false);
    throw new Error("Gateway timed out");
  });

  await expect(migrateAccountSpace(f.session, [], signal, label => labels.push(label), async () => {}))
    .rejects.toThrow("Gateway timed out");
  expect(f.actor()?.spacesMigrationCompleted).toBe(false);
  expect(f.privateRows.has(mark + "/existing")).toBe(true);
});

test("a previously migrated account cannot write preferences back to a PDS without Spaces, even on a fresh OAuth handle", async () => {
  const f = fixture(true); f.unsupported();
  await expect(personalSpaceClient(f.session).putRecord(pref, "self", { $type: pref })).rejects.toThrow("migrated personal Space is unavailable");
  expect(f.calls).toEqual(["com.atproto.space.getSpace", "com.atproto.repo.getRecord"]);
  expect(f.rows.has(pref + "/self")).toBe(false);
});
