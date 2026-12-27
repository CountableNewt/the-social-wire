import { Agent, type AppBskyActorDefs } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { getAtprotoNetwork } from "@/lib/atprotoNetwork";
import { createAuthenticatedAppViewAgent } from "@/lib/blueskySocialClient";

export const BLUESKY_MODERATION_DID = "did:plc:ar7c4by46qjdydhdevvrndac";

const DID_PATTERN = /^did:(plc:[a-z2-7]{24}|web:[^\s/?#]+)$/;
const BLOCK_COLLECTION = "app.bsky.graph.block";

export type SocialReportSubject = { did: string } | { uri: string; cid: string };

export type SocialModerationAction =
  | { kind: "muteAccount" | "unmuteAccount" | "blockAccount"; did: string }
  | { kind: "unblockAccount"; did: string; blockingUri?: string }
  | { kind: "muteThread" | "unmuteThread"; rootUri: string }
  | { kind: "report"; subject: SocialReportSubject; reasonType: string; reason?: string };

export type ModeratedAccountList = "muted" | "blocked";

/** Reports go to Bluesky Moderation, which isolated local networks cannot reach. */
export function socialReportingAvailable(): boolean {
  const network = getAtprotoNetwork();
  return network.chatServiceDid === "did:web:api.bsky.chat" && network.appLabelers === undefined;
}

export async function blockAccount(session: OAuthSession, did: string) {
  assertOtherAccount(session, did);
  return (await new Agent(session).com.atproto.repo.createRecord({
    repo: session.did,
    collection: BLOCK_COLLECTION,
    record: { $type: BLOCK_COLLECTION, subject: did, createdAt: new Date().toISOString() },
  })).data;
}

/**
 * A freshly created block may not have reached the AppView replica yet.
 * Pass its PDS-returned URI when available, otherwise it is discovered.
 */
export async function unblockAccount(session: OAuthSession, did: string, blockingUri?: string, assertViewer?: () => void) {
  assertOtherAccount(session, did);
  const blocking = blockingUri ?? (await createAuthenticatedAppViewAgent(session).app.bsky.actor.getProfile({ actor: did })).data.viewer?.blocking;
  assertViewer?.();
  if (!blocking) return { unblocked: true };
  const match = /^at:\/\/([^/]+)\/app\.bsky\.graph\.block\/([^/?#]+)$/.exec(blocking);
  if (!match || match[1] !== session.did) throw new Error("The block record does not belong to your account.");
  return (await new Agent(session).com.atproto.repo.deleteRecord({ repo: session.did, collection: BLOCK_COLLECTION, rkey: match[2]! })).data;
}

export async function sendModerationReport(session: OAuthSession, report: { reasonType: string; reason?: string; subject: { $type: string; [key: string]: unknown } }) {
  if (!/^(com\.atproto\.moderation|tools\.ozone\.report)\.defs#reason[A-Z][a-zA-Z]+$/.test(report.reasonType)) throw new Error("Select a valid report reason.");
  const reason = report.reason?.trim();
  if (reason && [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(reason)].length > 2000) throw new Error("Report details must be at most 2,000 characters.");
  return (await new Agent(session).withProxy("atproto_labeler", BLUESKY_MODERATION_DID).com.atproto.moderation.createReport({
    reasonType: report.reasonType,
    ...(reason ? { reason } : {}),
    subject: report.subject,
  })).data;
}

/** Returns the new block record URI, which callers need before the AppView indexes it. */
export async function performSocialModerationAction(session: OAuthSession, action: SocialModerationAction): Promise<{ blockingUri?: string }> {
  const graph = () => createAuthenticatedAppViewAgent(session).app.bsky.graph;
  switch (action.kind) {
    case "muteAccount":
      assertOtherAccount(session, action.did);
      await graph().muteActor({ actor: action.did });
      return {};
    case "unmuteAccount":
      assertOtherAccount(session, action.did);
      await graph().unmuteActor({ actor: action.did });
      return {};
    case "blockAccount": {
      const { uri } = await blockAccount(session, action.did);
      return { blockingUri: uri };
    }
    case "unblockAccount":
      await unblockAccount(session, action.did, action.blockingUri);
      return {};
    case "muteThread":
      assertPostUri(action.rootUri);
      await graph().muteThread({ root: action.rootUri });
      return {};
    case "unmuteThread":
      assertPostUri(action.rootUri);
      await graph().unmuteThread({ root: action.rootUri });
      return {};
    case "report": {
      if (!socialReportingAvailable()) throw new Error("This ATProto network has no moderation service configured.");
      const { subject } = action;
      if ("did" in subject) assertOtherAccount(session, subject.did);
      else assertPostUri(subject.uri);
      await sendModerationReport(session, {
        reasonType: action.reasonType,
        reason: action.reason,
        subject: "did" in subject
          ? { $type: "com.atproto.admin.defs#repoRef", did: subject.did }
          : { $type: "com.atproto.repo.strongRef", uri: subject.uri, cid: subject.cid },
      });
      return {};
    }
  }
}

export async function getModeratedAccounts(session: OAuthSession, list: ModeratedAccountList, cursor?: string, signal?: AbortSignal): Promise<{ accounts: AppBskyActorDefs.ProfileView[]; cursor?: string }> {
  const { graph } = createAuthenticatedAppViewAgent(session).app.bsky;
  if (list === "muted") {
    const { data } = await graph.getMutes({ limit: 50, cursor }, { signal });
    return { accounts: data.mutes, cursor: data.cursor };
  }
  const { data } = await graph.getBlocks({ limit: 50, cursor }, { signal });
  return { accounts: data.blocks, cursor: data.cursor };
}

function assertOtherAccount(session: OAuthSession, did: string) {
  if (!DID_PATTERN.test(did) || did === session.did) throw new Error("Select a valid account.");
}

function assertPostUri(uri: string) {
  if (!/^at:\/\/did:[^/]+\/app\.bsky\.feed\.post\/[^/?#]+$/.test(uri)) throw new Error("Select a valid conversation.");
}
