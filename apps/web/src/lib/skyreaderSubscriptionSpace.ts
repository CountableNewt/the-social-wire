import type { OAuthSession } from "@atproto/oauth-client-browser";
import { SpacePermission } from "@atproto/oauth-scopes";
import { isValidDid, isValidRecordKey } from "@atproto/syntax";
import { isUnsupportedSpacesResponse } from "latr-packages/gateway-client";
import type { RepoRecord, SkyreaderFeedSubscriptionRecord } from "./pdsClient";
import { OAuthRequestAuthorizationError } from "./oauthScopeRecovery";
import { SKYREADER_SPACE_TYPE, SKYREADER_SUBSCRIPTION } from "./skyreaderSubscriptionScope";

type Session = Pick<OAuthSession, "did" | "fetchHandler" | "getTokenInfo">;
export const HISTORICAL_SUBSCRIPTION_SPACE = "app.thesocialwire.personal";
type SubscriptionSpaceType = typeof HISTORICAL_SUBSCRIPTION_SPACE | typeof SKYREADER_SPACE_TYPE;
type Operation = "read" | "create" | "update" | "delete" | "manage";
type FeedRecord = RepoRecord<SkyreaderFeedSubscriptionRecord>;
const policyType = "com.atproto.personalspace.policy";
const scopeMessage = "Reconnect your account to authorize the private Skyreader feed list, or explicitly choose Public when adding a feed.";

class SpaceError extends Error {
  constructor(readonly status: number, readonly code: string, readonly body: unknown) {
    super([401, 403].includes(status) || ["RepoNotFound", "NotAuthorized", "InsufficientScope"].includes(code)
      ? scopeMessage : `Skyreader subscription request failed (${status}, ${code}).`);
  }
}

const pendingChecks = {
  [SKYREADER_SPACE_TYPE]: new WeakMap<Session, Promise<boolean>>(),
  [HISTORICAL_SUBSCRIPTION_SPACE]: new WeakMap<Session, Promise<boolean>>(),
};
const missingSince = {
  [SKYREADER_SPACE_TYPE]: new WeakMap<Session, number>(),
  [HISTORICAL_SUBSCRIPTION_SPACE]: new WeakMap<Session, number>(),
};
const verifiedSpaces = {
  [SKYREADER_SPACE_TYPE]: new WeakSet<Session>(),
  [HISTORICAL_SUBSCRIPTION_SPACE]: new WeakSet<Session>(),
};

function isMissingSpace(error: unknown) {
  return error instanceof SpaceError && [400, 404].includes(error.status) &&
    ["SpaceNotFound", "SpaceDeleted"].includes(error.code);
}

function unavailableHistoricalAccess(error: unknown) {
  if (error instanceof Error && error.cause instanceof OAuthRequestAuthorizationError) return true;
  return error instanceof SpaceError && error.status >= 400 && error.status < 500 && (
    [401, 403].includes(error.status) ||
    ["RepoNotFound", "NotAuthorized", "InsufficientScope", "SpaceNotFound", "SpaceDeleted"].includes(error.code)
  );
}

async function permitsSubscriptionSpace(session: Session, spaceType: SubscriptionSpaceType, operation: Operation) {
  if (typeof session.getTokenInfo !== "function" || !isValidDid(session.did)) return false;
  const { scope } = await session.getTokenInfo(false);
  const target = {authority: session.did, skey: "self", spaceType} as const;
  return scope?.split(/\s+/).some(token => {
    const grant = SpacePermission.fromString(token)?.withResolvedAuthority(session.did);
    if (!grant || grant.spaceType !== spaceType) return false;
    if (operation === "manage") return grant.matches({...target, manage: "create"});
    if (operation === "read") return grant.matches({...target, action: "read"});
    return grant.withDefaultCollections([SKYREADER_SUBSCRIPTION]).matches({...target, collection: SKYREADER_SUBSCRIPTION, action: operation});
  }) ?? false;
}

export class SkyreaderSubscriptionSpace {
  readonly ref: string;
  constructor(private readonly session: Session, private readonly spaceType: SubscriptionSpaceType = SKYREADER_SPACE_TYPE) {
    this.ref = `at:space/${session.did}/${spaceType}/self`;
  }

  private permits(operation: Operation) {
    return permitsSubscriptionSpace(this.session, this.spaceType, operation);
  }

  private async request(method: string, params: Record<string, unknown>, write = false) {
    const query = new URLSearchParams();
    if (!write) for (const [name, value] of Object.entries(params)) query.set(name, String(value));
    const response = await this.session.fetchHandler(`/xrpc/com.atproto.space.${method}${write ? "" : "?" + query}`, {
      signal: AbortSignal.timeout(20_000),
      ...(write ? {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(params)} : {}),
    }).catch((error: unknown) => {
      if (error instanceof OAuthRequestAuthorizationError) throw new Error(scopeMessage, {cause: error});
      throw error;
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new SpaceError(response.status, body?.error ?? "UnknownError", body);
    }
    if (method === "deleteRecord") return {};
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid Skyreader Space response.");
    return body as Record<string, unknown>;
  }

  private markMissing() {
    verifiedSpaces[this.spaceType].delete(this.session);
    missingSince[this.spaceType].set(this.session, Date.now());
  }

  private async checkSpace(intent: "read" | "delegate" | "create"): Promise<boolean> {
    // Membership requests run for every feed and unread-count page. Recheck
    // missing optional lists less often there, but keep explicit reads fresh.
    const checks = pendingChecks[this.spaceType];
    const pending = checks.get(this.session);
    if (pending) {
      const available = await pending;
      if (available || intent !== "create") return available;
    }
    // A deliberate create must bypass a negative result, even one in flight.
    if (intent === "create") return this.open(true);
    const missing = missingSince[this.spaceType].get(this.session);
    const retryAfter = intent === "delegate" && this.spaceType === SKYREADER_SPACE_TYPE ? 300_000 : 30_000;
    if (missing !== undefined && Date.now() - missing < retryAfter) return false;
    const check = this.open(false);
    checks.set(this.session, check);
    try { return await check; }
    finally { checks.delete(this.session); }
  }

  private async open(forCreate: boolean): Promise<boolean> {
    let result: Record<string, unknown>;
    try { result = await this.request("getSpace", { space: this.ref }); }
    catch (error) {
      if (!(error instanceof SpaceError)) throw error;
      if (isUnsupportedSpacesResponse(error.status, error.body)) {
        if (forCreate) throw new Error("Your PDS does not support private Skyreader feed lists. Choose Public to publish this subscription.");
        return false;
      }
      if (!isMissingSpace(error)) throw error;
      if (!forCreate) {
        this.markMissing();
        return false;
      }
      if (!await this.permits("manage")) throw new Error(scopeMessage);
      try {
        await this.request("createSpace", {spaceType: SKYREADER_SPACE_TYPE, skey: "self", policy: {$type: policyType}}, true);
      } catch (creationError) {
        if (!(creationError instanceof SpaceError && creationError.code === "SpaceAlreadyExists")) throw creationError;
      }
      result = await this.request("getSpace", {space: this.ref});
    }
    const policy = result.policy;
    if (result.space !== this.ref || !policy || typeof policy !== "object" || !("$type" in policy) || policy.$type !== policyType) {
      throw new Error("This Skyreader Space does not have the required account-only policy.");
    }
    missingSince[this.spaceType].delete(this.session);
    verifiedSpaces[this.spaceType].add(this.session);
    return true;
  }

  private params(rkey: string) {
    return {space: this.ref, repo: this.session.did, collection: SKYREADER_SUBSCRIPTION, rkey};
  }

  private validate(body: Record<string, unknown>, rkey: string): FeedRecord {
    const uri = `${this.ref}/${this.session.did}/${SKYREADER_SUBSCRIPTION}/${rkey}`;
    if (body.uri !== uri || typeof body.cid !== "string" || !body.cid || !body.value || typeof body.value !== "object" ||
        !("$type" in body.value) || body.value.$type !== SKYREADER_SUBSCRIPTION) throw new Error("Invalid Skyreader subscription record.");
    return {uri, cid: body.cid, value: body.value as SkyreaderFeedSubscriptionRecord};
  }

  async list(): Promise<FeedRecord[]> {
    if (!await this.permits("read")) return [];
    try { return await this.listExisting(); }
    catch (error) {
      if (this.spaceType === HISTORICAL_SUBSCRIPTION_SPACE && unavailableHistoricalAccess(error)) return [];
      throw error;
    }
  }

  private async listExisting(): Promise<FeedRecord[]> {
    if (!await this.checkSpace("read")) return [];
    const records: FeedRecord[] = [];
    const cursors = new Set<string>();
    let cursor: unknown;
    do {
      const page = await this.request("listRecords", {space: this.ref, repo: this.session.did, collection: SKYREADER_SUBSCRIPTION, limit: 100, ...(cursor ? {cursor} : {})});
      if (!Array.isArray(page.records) || page.records.length > 100) throw new Error("Invalid Skyreader list page.");
      for (const row of page.records) {
        if (!row || row.collection !== SKYREADER_SUBSCRIPTION || !isValidRecordKey(row.rkey)) throw new Error("Invalid Skyreader list record.");
        const uri = `${this.ref}/${this.session.did}/${SKYREADER_SUBSCRIPTION}/${row.rkey}`;
        if (row.uri !== undefined && row.uri !== uri) throw new Error("Invalid Skyreader subscription URI.");
        records.push(this.validate(row.value ? {...row, uri} : await this.request("getRecord", this.params(row.rkey)), row.rkey));
      }
      cursor = page.cursor;
      if (cursor !== undefined) {
        if (typeof cursor !== "string" || !cursor || cursors.has(cursor)) throw new Error("Invalid Skyreader list cursor.");
        cursors.add(cursor);
      }
    } while (cursor);
    return records;
  }

  async get(rkey: string) {
    if (!await this.permits("read")) throw new Error(scopeMessage);
    if (!await this.checkSpace("read")) throw new Error("The private Skyreader feed list is unavailable.");
    return this.validate(await this.request("getRecord", this.params(rkey)), rkey);
  }

  async write(action: "create" | "update", rkey: string, record: object) {
    if (action === "create" && this.spaceType !== SKYREADER_SPACE_TYPE) throw new Error("New subscriptions require a Skyreader feed list.");
    if (action === "create" && !/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/.test(rkey)) throw new Error("New Skyreader subscriptions require a TID.");
    if (!await this.permits(action)) throw new Error(scopeMessage);
    if (!await this.checkSpace(action === "create" ? "create" : "read")) throw new Error("The private Skyreader feed list is unavailable.");
    const body = await this.request(action === "create" ? "createRecord" : "putRecord", {...this.params(rkey), record}, true);
    const {uri, cid} = this.validate({...body, value: record}, rkey);
    return {uri, cid};
  }

  async delete(rkey: string) {
    if (!await this.permits("delete")) throw new Error(scopeMessage);
    if (!await this.checkSpace("read")) throw new Error("The private Skyreader feed list is unavailable.");
    await this.request("deleteRecord", this.params(rkey), true);
  }

  async delegation() {
    if (!await this.permits("read")) return undefined;
    if (!verifiedSpaces[this.spaceType].has(this.session) && !await this.checkSpace("delegate")) return undefined;
    let token: unknown;
    try {
      ({token} = await this.request("getDelegationToken", {space: this.ref}));
    } catch (error) {
      if (isMissingSpace(error)) {
        this.markMissing();
        return undefined;
      }
      throw error;
    }
    if (typeof token !== "string" || !token || token.length > 32_768) throw new Error("Invalid Skyreader Space delegation.");
    return token;
  }
}

// Never share a token between requests: each delegation authorizes one sync.
export function skyreaderSubscriptionDelegation(session: Session, spaceType: SubscriptionSpaceType = SKYREADER_SPACE_TYPE) {
  return new SkyreaderSubscriptionSpace(session, spaceType).delegation().catch((error: unknown) => {
    if (spaceType === HISTORICAL_SUBSCRIPTION_SPACE && unavailableHistoricalAccess(error)) return undefined;
    throw error;
  });
}
