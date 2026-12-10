import { afterEach, expect, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { ReadStateError } from "@samclemente/social-wire-read-state";
import { PersonalSpaceRequestError } from "@/lib/personalSpaceClient";
import * as Transport from "@/lib/socialWireGatewayClient";
import { PDSReadStateGateway } from "@/lib/pdsReadStateGateway";
import { READ_STATE_RESTORING_MESSAGE, READ_STATE_SCOPE_CONFLICT_MESSAGE, readStateErrorMessage, readStateStatusMessage } from "@/lib/pdsReadStateMessages";

let restore: (() => void) | undefined;
afterEach(() => restore?.());
function gateway(status: number, body: unknown) {
  const fetch = spyOn(Transport, "gatewayFetch").mockResolvedValue(Response.json(body, { status }));
  restore = () => fetch.mockRestore();
  return new PDSReadStateGateway({ did: "did:plc:viewer" } as unknown as OAuthSession, () => {});
}

test("scope overlap retains an actionable typed conflict without suggesting reauthorization", async () => {
  try { await gateway(409, { error: "ReadStateMigrationScopeConflict" }).exportPage(); throw new Error("Expected failure"); }
  catch (error) {
    expect(error).toBeInstanceOf(ReadStateError);
    expect((error as ReadStateError).code).toBe("migration_scope_conflict");
    expect(readStateErrorMessage(error)).toBe(READ_STATE_SCOPE_CONFLICT_MESSAGE);
    expect(readStateErrorMessage(error)).toContain("Mark All As Read");
    expect(readStateErrorMessage(error)).not.toContain("Sign in");
  }
});
test("projection readiness is distinguished from unrelated 503 and CAS conflicts", async () => {
  await expect(gateway(503, { error: "ReadStateNotReady" }).status()).rejects.toThrow(READ_STATE_RESTORING_MESSAGE);
  restore?.();
  await expect(gateway(409, { error: "DifferentConflict" }).exportPage()).rejects.toMatchObject({ code: "conflict" });
  restore?.();
  await expect(gateway(503, { error: "DifferentUnavailable" }).status()).rejects.toMatchObject({ status: 503 });
});
test("reports which server step needs a retry after Space record creation", async () => {
  const failure = { error: "InternalServerError" };
  const begin = await gateway(500, failure).beginSpace("delegation").catch(error => error);
  expect(readStateErrorMessage(begin)).toContain("start or resume");
  expect(readStateErrorMessage(begin)).toContain("HTTP 500");
  restore?.();
  const confirm = await gateway(503, failure).confirmSpace("delegation").catch(error => error);
  expect(readStateErrorMessage(confirm)).toContain("saved in your personal Space");
  restore?.();
  const denied = await gateway(403, failure).confirmSpace("delegation").catch(error => error);
  expect(readStateErrorMessage(denied)).toContain("Sign in again");
});

test("recognizes current and older AppView export errors without attributing them to another device", async () => {
  for (const [name, reason, code] of [
    ["ReadStateRevisionChanged", "revisionChanged", "stale_migration_export"],
    ["ReadStateAlreadyMigrated", "alreadyMigrated", "stale_migration_export"],
    ["ReadStateLegacyScopeUnavailable", "legacyScopeUnavailable", "legacy_scope_unavailable"],
  ]) {
    for (const failure of [{ error: name }, { error: "InternalServerError", message: "Read-state migration could not be confirmed: " + reason }]) {
      await expect(gateway(409, failure).exportPage()).rejects.toMatchObject({ code });
      restore?.();
    }
    expect(readStateErrorMessage(code)).toBeDefined();
    expect(readStateErrorMessage(code)).not.toContain("another device");
  }
});
test("empty-queue historical errors do not override current projection readiness", () => {
  const status = { authority: "pds" as const, migrationState: "verified" as const, legacyRevision: 1, projectionReady: false };
  expect(readStateStatusMessage(status, { viewerDid: "did:plc:viewer", entries: [] })).toBe(READ_STATE_RESTORING_MESSAGE);
  expect(readStateStatusMessage(status, { viewerDid: "did:plc:viewer", entries: [], lastError: "reauthorize" })).toBe(READ_STATE_RESTORING_MESSAGE);
  expect(readStateStatusMessage({ ...status, projectionReady: true })).toBeUndefined();
  expect(readStateErrorMessage("unavailable")).toContain("pending changes");
});

test("durable receipt conflicts and blocked storage explain preservation rather than repeatedly requesting sign-in", () => {
  expect(readStateErrorMessage("conflicting_sequence")).toContain("Pending changes remain protected");
  expect(readStateErrorMessage("outbox_unavailable")).toContain("Close other Social Wire tabs");
});

test("optional cleanup permission is surfaced without overriding canonical restoration or write failures", () => {
  const outbox={viewerDid:"did:plc:alice",entries:[],garbageCollection:{viewerDid:"did:plc:alice",candidates:[],lastError:"reauthorize"}};
  expect(readStateStatusMessage(undefined,outbox)).toContain("allow cleanup");
  expect(readStateStatusMessage({authority:"pds",migrationState:"verified",legacyRevision:0,projectionReady:false},outbox)).toBe(READ_STATE_RESTORING_MESSAGE);
});

test("historical failures require queued work or a retained publication checkpoint", () => {
 const status = { authority: "pds" as const, migrationState: "verified" as const, legacyRevision: 1, projectionReady: true };
 const historical = { viewerDid: "did:plc:viewer", entries: [], lastError: "unavailable" };
 expect(readStateStatusMessage(status, historical)).toBeUndefined();
 expect(historical.lastError).toBe("unavailable");
 expect(readStateStatusMessage(status, { ...historical, publication: { baseCid: "checkpoint", revision: 2, uploaded: [] } })).toContain("pending changes");
 expect(readStateStatusMessage(status, { ...historical, garbageCollection: { viewerDid: historical.viewerDid, candidates: [], lastError: "reauthorize" } })).toContain("allow cleanup");
});

test("Space diagnostics identify the operation without displaying upstream payloads", () => {
  const error = new PersonalSpaceRequestError(429, "private upstream text", undefined, undefined, "com.atproto.space.listRecords");
  const message = readStateErrorMessage(error);
  expect(message).toContain("list the records already in your personal Space");
  expect(message).toContain("HTTP 429");
  expect(message).not.toContain("private upstream text");
  expect(readStateErrorMessage("incomplete_generation")).toContain("records needed to verify");
  expect(readStateErrorMessage("size_limit")).toContain("record limit");
});
