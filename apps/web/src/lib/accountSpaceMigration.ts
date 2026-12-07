import type { OAuthSession } from "@atproto/oauth-client-browser";
import { personalSpaceClient } from "./personalSpaceClient";
import { hasRecords, publicInventory, readActor, repoHead, writeActor } from "./accountSpaceMigrationRepository";
import { legacyEntryMarks, publicMigrationCollections } from "./accountSpaceCollections";

type Check = { state: "ready" | "unsupported" } | { state: "pending"; publicCollections: string[] };
type Progress = (label: string) => void;

async function confirmHistoricalMarks(session: OAuthSession, signal: AbortSignal) {
  const client = personalSpaceClient(session);
  for (const collection of legacyEntryMarks) {
    if (!await hasRecords(session, collection, "private", signal)) continue;
    const { PDSReadStateGateway } = await import("./pdsReadStateGateway");
    const status = await new PDSReadStateGateway(session, () => signal.throwIfAborted()).confirmSpace(await client.getDelegationToken(), true);
    if (status.storage !== "space" || status.authority !== "pds" || status.migrationState !== "verified" || status.spaceUri !== await client.ensure())
      throw new Error("The server could not confirm your historical read marks. Retry migration.");
    return;
  }
}

async function hasUnmigratedHistoryOrDrafts(session: OAuthSession, signal: AbortSignal): Promise<boolean> {
  const [{ hasLegacyArticleDrafts }, { listArticleDrafts, listArticleDraftSyncStates }, { PDSReadStateGateway }] = await Promise.all([
    import("./articles/articleDraftLegacyClient"), import("./articles/articleDraftStorage"), import("./pdsReadStateGateway"),
  ]);
  const [legacy, drafts, states, history] = await Promise.all([
    hasLegacyArticleDrafts({ session, viewerDid: session.did, signal }),
    listArticleDrafts(session.did),
    listArticleDraftSyncStates(session.did),
    new PDSReadStateGateway(session, () => signal.throwIfAborted()).status(),
  ]);
  if (legacy || history.storage !== "space" || history.authority !== "pds" || history.migrationState !== "verified" ||
      history.spaceUri !== await personalSpaceClient(session).ensure() || states.some(state => state.pending)) return true;
  const synced = new Map(states.map(state => [state.draftId, state]));
  return drafts.some(draft => {
    const state = synced.get(draft.id);
    return !state?.serverRevision || state.ackedLocalRevision !== draft.revision;
  });
}

export async function checkAccountSpaceMigration(session: OAuthSession, signal: AbortSignal): Promise<Check> {
  const actor = await readActor(session, signal) ?? await writeActor(session, false, signal);
  const client = personalSpaceClient(session);
  client.accountMigrationComplete = actor.value.spacesMigrationCompleted === true;
  if (client.accountMigrationComplete) return { state: "ready" };
  if (!await client.ensure()) return { state: "unsupported" };
  const head = await repoHead(session, signal);
  const publicCollections = await publicInventory(session, signal);
  if (publicCollections.length) return { state: "pending", publicCollections };

  for (const collection of publicMigrationCollections) {
    if (!await hasRecords(session, collection, "private", signal)) continue;
    if (await hasUnmigratedHistoryOrDrafts(session, signal)) break;
    await confirmHistoricalMarks(session, signal);
    await writeActor(session, true, signal, actor, head);
    client.accountMigrationComplete = true;
    return { state: "ready" };
  }
  return { state: "pending", publicCollections };
}

export async function migrateAccountSpace(session: OAuthSession, publicCollections: string[], signal: AbortSignal,
  report: Progress, migrateHistory: () => Promise<void>) {
  const client = personalSpaceClient(session);
  const copy = async (collection: string) => {
    signal.throwIfAborted();
    if (!await client.migrateCollection(collection, { refresh: true, signal }) || client.pendingCleanupCollections.has(collection))
      throw new Error("Public records still need cleanup. Sign in again to grant access, then retry.");
  };

  // Preserve the legacy read-state fence until the converted journal is verified.
  const historySources = ["app.thesocialwire.readStateChunk", "app.thesocialwire.readState"];
  for (const collection of publicCollections) {
    if (historySources.includes(collection) || collection === "at.skej.schedule") continue;
    report(collection.includes("articleDraft") ? "Moving article drafts…" : collection.endsWith(".preferences") ? "Moving app preferences…" : "Moving account records…");
    await copy(collection);
  }
  signal.throwIfAborted();
  await migrateHistory();
  await confirmHistoricalMarks(session, signal);
  for (const source of historySources) if (publicCollections.includes(source)) await copy(source);

  report("Verifying article drafts and schedules…");
  const { verifyPrivateContent } = await import("./privateContentMigration");
  let verified = false;
  let reason: string | undefined;
  let reconnectScheduling = false;
  await verifyPrivateContent(session, [], signal, () => signal.throwIfAborted(), row => {
    verified = row.drafts.verified && row.schedules.verified;
    reconnectScheduling = Boolean(row.drafts.verified && row.schedules.reconnectScheduling);
    reason = !row.drafts.verified ? row.drafts.message : row.schedules.message;
    report(!row.drafts.verified ? "Verifying article drafts and attachments…" : "Verifying scheduled posts and articles…");
  });
  if (!verified) throw Object.assign(new Error(reason ?? "Private content verification was interrupted."), { reconnectScheduling });
  report("Checking public records before finishing…");
  const head = await repoHead(session, signal);
  if ((await publicInventory(session, signal)).length) throw new Error("Public records remain on the PDS. Retry to resume migration.");
  await writeActor(session, true, signal, await readActor(session, signal), head);
  client.accountMigrationComplete = true;
}
