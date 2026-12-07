import type { OAuthSession } from "@atproto/oauth-client-browser";
import { OAuthRequestAuthorizationError } from "@/lib/oauthScopeRecovery";

export const PERSONAL_SPACE_TYPE = "app.thesocialwire.personal";
export const PERSONAL_CONFIGURATION_COLLECTIONS = ["app.thesocialwire.folder", "app.thesocialwire.publicationPrefs", "site.standard.graph.subscription", "app.skyreader.feed.subscription"] as const;
export const PERSONAL_SPACE_SCOPE = `space:${PERSONAL_SPACE_TYPE}?manage=create`;
export const SCHEDULE_SPACE_COLLECTIONS = ["at.skej.schedule", "community.lexicon.calendar.event", "app.thesocialwire.scheduleRevision"];
export const SCHEDULE_SPACE_SCOPE = `space:${PERSONAL_SPACE_TYPE}?${SCHEDULE_SPACE_COLLECTIONS.map(collection => "collection=" + collection).join("&")}`;
export type PersonalSpaceRecord<T> = { uri: string; cid: string; value: T; space: string };

export class PersonalSpaceRequestError extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfter?: string, readonly rateLimitReset?: string, readonly method?: string) {
    super(`Personal Space request failed (${status}, ${code}).`);
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value);
}

/** Personal data never falls back to the public repo after a supported Space fails. */
export class PersonalSpaceClient {
  private ready?: Promise<string | null>;
  readonly pendingCleanupCollections = new Set<string>();
  private copiedCollections = new Set<string>();
  private delegationRequest?: Promise<string>;
  private collections = new Map<string, Promise<void>>();
  private migrations = new Map<string, Promise<PersonalSpaceRecord<unknown> | null | undefined>>();
  constructor(private readonly session: Pick<OAuthSession, "did" | "fetchHandler"> & Partial<Pick<OAuthSession,"getTokenInfo">>) {}

  private async request(method: string, params: Record<string, unknown>, write = false): Promise<Record<string, unknown>> {
    const query = new URLSearchParams();
    if (!write) for (const [key, value] of Object.entries(params)) query.set(key, String(value));
    const response = await this.session.fetchHandler(`/xrpc/${method}${write ? "" : `?${query}`}`, {
      signal: AbortSignal.timeout(20_000),
      ...(write ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(params) } : {}),
    });
    const body: unknown = response.ok ? await response.json() : await response.json().catch(() => null);
    if (!response.ok) throw new PersonalSpaceRequestError(response.status,
      body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "UnknownError",
      response.headers.get("retry-after") ?? undefined, response.headers.get("ratelimit-reset") ?? undefined, method);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid Personal Space response.");
    return body as Record<string, unknown>;
  }

  private async open(): Promise<string | null> {
    const space = `at:space/${this.session.did}/${PERSONAL_SPACE_TYPE}/self`;
    let result: Record<string, unknown>;
    try { result = await this.request("com.atproto.space.getSpace", { space }); }
    catch (error) {
      // A status alone cannot distinguish unsupported PDSes from outages/auth failures.
      if (error instanceof PersonalSpaceRequestError && error.code === "MethodNotImplemented" && [400, 404, 501].includes(error.status)) return null;
      if (!(error instanceof PersonalSpaceRequestError && error.code === "SpaceNotFound")) throw error;
      try {
        await this.request("com.atproto.space.createSpace", { spaceType: PERSONAL_SPACE_TYPE, skey: "self", policy: { $type: "com.atproto.personalspace.policy" } }, true);
      } catch (creationError) {
        if (!(creationError instanceof PersonalSpaceRequestError && creationError.code === "SpaceAlreadyExists")) throw creationError;
      }
      result = await this.request("com.atproto.space.getSpace", { space });
    }
    const policy = result.policy;
    if (result.space !== space || !policy || typeof policy !== "object" || !("$type" in policy) || policy.$type !== "com.atproto.personalspace.policy")
      throw new Error("Personal Space must use the account-only personal policy.");
    return space;
  }

  async ensure(): Promise<string | null> {
    this.ready ??= this.open();
    try {
      const space = await this.ready;
      // Retry unsupported hosts on future calls, allowing PDS upgrades without logout.
      if (!space) this.ready = undefined;
      return space;
    } catch (error) { this.ready = undefined; throw error; }
  }

  private validateRecord<T>(body: Record<string, unknown>, space: string, collection: string, rkey: string): PersonalSpaceRecord<T> {
    if (body.uri !== `${space}/${this.session.did}/${collection}/${rkey}` || typeof body.cid !== "string" || !body.cid ||
      !body.value || typeof body.value !== "object" || !("$type" in body.value) || body.value.$type !== collection)
      throw new Error("Invalid Personal Space record.");
    return { uri: body.uri, cid: body.cid, value: body.value, space } as PersonalSpaceRecord<T>;
  }

  private async read<T>(space: string, collection: string, rkey: string): Promise<PersonalSpaceRecord<T> | null> {
    try { return this.validateRecord<T>(await this.request("com.atproto.space.getRecord", { space, repo: this.session.did, collection, rkey }), space, collection, rkey); }
    catch (error) {
      if (error instanceof PersonalSpaceRequestError && ["RecordNotFound", "RepoNotFound"].includes(error.code)) return null;
      throw error;
    }
  }

  /** undefined means positively unsupported; null means supported, with no existing record. */
  async getMigratedRecord<T>(collection: string, rkey: string): Promise<PersonalSpaceRecord<T> | null | undefined> {
    const key = `${collection}/${rkey}`;
    const pending = this.migrations.get(key);
    if (pending) return pending as Promise<PersonalSpaceRecord<T> | null | undefined>;
    const migration = this.migrate<T>(collection, rkey);
    this.migrations.set(key, migration);
    try { return await migration; } finally { this.migrations.delete(key); }
  }

  private async migrate<T>(collection: string, rkey: string): Promise<PersonalSpaceRecord<T> | null | undefined> {
    const space = await this.ensure();
    if (!space) return undefined;
    const current = await this.read<T>(space, collection, rkey);
    const deletion = !current && PERSONAL_CONFIGURATION_COLLECTIONS.includes(collection as typeof PERSONAL_CONFIGURATION_COLLECTIONS[number])
      ? await this.deletionMarker(space, collection, rkey) : null;

    let legacy: Record<string, unknown>;
    try { legacy = await this.request("com.atproto.repo.getRecord", { repo: this.session.did, collection, rkey }); }
    catch (error) {
      if (error instanceof PersonalSpaceRequestError && error.code === "RecordNotFound") return current;
      throw error;
    }
    this.validateLegacy(legacy, collection, rkey);
    if (deletion) {
      if (deletion.source.cid !== legacy.cid) await this.archiveLegacy(legacy);
      await this.cleanupLegacy(collection, rkey, String(legacy.cid));
      return null;
    }
    let created = false;
    if (!current) try {
      await this.request("com.atproto.space.createRecord", { space, repo: this.session.did, collection, rkey, record: legacy.value }, true);
      created = true;
    } catch (error) {
      // Another device's existing destination always wins over a legacy copy.
      if (!(error instanceof PersonalSpaceRequestError && error.code === "RecordAlreadyExists")) throw error;
    }
    const copied = current ?? await this.read<T>(space, collection, rkey);
    if (!copied || created && canonical(copied.value) !== canonical(legacy.value)) throw new Error("Personal Space migration could not be verified.");
    if (canonical(copied.value) !== canonical(legacy.value)) await this.archiveLegacy(legacy);
    await this.cleanupLegacy(collection,rkey,String(legacy.cid));
    return copied;
  }

  private async requireSpace(): Promise<string> {
    const space = await this.ensure();
    if (!space) throw new Error("This PDS does not support Personal Spaces.");
    return space;
  }

  private validateLegacy(legacy: Record<string, unknown>, collection: string, rkey: string): void {
    if (typeof legacy.cid !== "string" || !legacy.cid || legacy.uri !== `at://${this.session.did}/${collection}/${rkey}`
      || !legacy.value || typeof legacy.value !== "object" || !("$type" in legacy.value) || legacy.value.$type !== collection)
      throw new Error("Invalid legacy source identity.");
  }

  private async deletionKey(collection: string, rkey: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`delete\nat://${this.session.did}/${collection}/${rkey}`));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  private async deletionMarker(space: string, collection: string, rkey: string): Promise<{ source: { uri: string; cid: string } } | null> {
    const record = await this.read<{ deleted?: boolean; source?: { uri?: string; cid?: string }; value?: { $type?: string } }>(space, "app.thesocialwire.migrationRecord", await this.deletionKey(collection, rkey));
    if (!record) return null;
    const value = record.value;
    if (value.deleted !== true || value.source?.uri !== `at://${this.session.did}/${collection}/${rkey}`
      || typeof value.source.cid !== "string" || !value.source.cid || value.value?.$type !== collection)
      throw new Error("Invalid configuration deletion marker.");
    return { source: { uri: value.source.uri, cid: value.source.cid } };
  }

  private async cleanupLegacy(collection: string, rkey: string, cid: string): Promise<void> {
    try {
      await this.request("com.atproto.repo.deleteRecord", { repo: this.session.did, collection, rkey, swapRecord: cid }, true);
    } catch (error) {
      const denied = error instanceof PersonalSpaceRequestError && error.status === 403
        || error instanceof OAuthRequestAuthorizationError && error.status === 403;
      if (!denied) throw error;
      this.pendingCleanupCollections.add(collection);
      if (typeof window !== "undefined") window.dispatchEvent(new window.CustomEvent("socialwire:personal-space-cleanup", { detail: { viewerDid:this.session.did } }));
      return;
    }
  }

  private async archiveLegacy(legacy: Record<string, unknown>): Promise<void> {
    const collection = "app.thesocialwire.migrationRecord", space = await this.requireSpace();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${legacy.uri}\n${legacy.cid}`));
    const rkey = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (!/^[a-zA-Z0-9]{1,256}$/.test(rkey)) throw new Error("Invalid legacy source CID.");
    const value = { $type: collection, source: { uri: legacy.uri, cid: legacy.cid }, value: legacy.value };
    try { await this.request("com.atproto.space.createRecord", { space, repo: this.session.did, collection, rkey, record: value }, true); }
    catch (error) { if (!(error instanceof PersonalSpaceRequestError && error.code === "RecordAlreadyExists")) throw error; }
    const saved = await this.read(space, collection, rkey);
    if (!saved || canonical(saved.value) !== canonical(value)) throw new Error("Legacy configuration archive could not be verified.");
  }

  /** Copy each complete public collection before retiring its source records. */
  async migrateCollection(collection: string, { retryCleanup = true } = {}): Promise<boolean> {
    if (!await this.ensure()) return false;
    if (!retryCleanup && this.copiedCollections.has(collection)) return true;
    let pending = this.collections.get(collection);
    if (!pending) {
      pending = this.copyCollection(collection);
      this.collections.set(collection, pending);
    }
    try {
      await pending;
      this.copiedCollections.add(collection);
      if (this.pendingCleanupCollections.has(collection) && this.collections.get(collection) === pending) this.collections.delete(collection);
      return true;
    }
    catch (error) { this.collections.delete(collection); throw error; }
  }

  private async copyCollection(collection: string): Promise<void> {
    const records: Record<string, unknown>[] = [], cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.request("com.atproto.repo.listRecords", { repo: this.session.did, collection, limit: 100, ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(page.records) || page.records.length > 100 || records.length + page.records.length > 10000) throw new Error("Invalid configuration migration page.");
      for (const record of page.records) {
        if (!record || typeof record !== "object" || typeof record.uri !== "string" || typeof record.cid !== "string"
          || !record.uri.startsWith(`at://${this.session.did}/${collection}/`) || !record.value || typeof record.value !== "object" || record.value.$type !== collection)
          throw new Error("Invalid configuration migration record.");
        records.push(record);
      }
      if (page.cursor !== undefined && (typeof page.cursor !== "string" || !page.cursor || cursors.has(page.cursor))) throw new Error("Incomplete configuration migration.");
      cursor = page.cursor as string | undefined; if (cursor) cursors.add(cursor);
    } while (cursor);
    this.pendingCleanupCollections.delete(collection);
    // Each record is verified (and conflicting legacy content archived) before its conditional source deletion.
    for (const record of records) {
      const key = String(record.uri).split("/").at(-1)!;
      const copied = await this.getMigratedRecord(collection, key);
      if (copied === undefined) throw new Error("Configuration migration could not be verified.");

    }

  }

  async deleteRecord(collection: string, rkey: string): Promise<void> {
    const space = await this.requireSpace();
    if (PERSONAL_CONFIGURATION_COLLECTIONS.includes(collection as typeof PERSONAL_CONFIGURATION_COLLECTIONS[number])) {
      let legacy: Record<string, unknown> | undefined;
      try { legacy = await this.request("com.atproto.repo.getRecord", { repo: this.session.did, collection, rkey }); }
      catch (error) { if (!(error instanceof PersonalSpaceRequestError && error.code === "RecordNotFound")) throw error; }
      if (legacy) this.validateLegacy(legacy, collection, rkey);
      const current = legacy ?? await this.read<Record<string, unknown>>(space, collection, rkey);
      if (current) {
        const archiveCollection = "app.thesocialwire.migrationRecord", key = await this.deletionKey(collection, rkey);
        const value = { $type: archiveCollection, source: { uri: `at://${this.session.did}/${collection}/${rkey}`, cid: current.cid }, value: current.value, deleted: true };
        try { await this.request("com.atproto.space.createRecord", { space, repo: this.session.did, collection: archiveCollection, rkey: key, record: value }, true); }
        catch (error) { if (!(error instanceof PersonalSpaceRequestError && error.code === "RecordAlreadyExists")) throw error; }
        const marker = await this.deletionMarker(space, collection, rkey);
        if (!marker) throw new Error("Configuration deletion marker could not be verified.");
        if (legacy) {
          if (marker.source.cid !== legacy.cid) await this.archiveLegacy(legacy);
          await this.cleanupLegacy(collection, rkey, String(legacy.cid));
        }
      }
    }
    await this.request("com.atproto.space.deleteRecord", { space, repo: this.session.did, collection, rkey }, true);
  }

  async createAutoRecord<T>(collection: string, record: T): Promise<{ uri: string; cid: string }> {
    const space = await this.requireSpace();
    const result = await this.request("com.atproto.space.createRecord", { space, repo: this.session.did, collection, record }, true);
    if (typeof result.uri !== "string") throw new Error("Invalid configuration record identity.");
    const rkey = result.uri.split("/").at(-1)!;
    if (!/^[A-Za-z0-9._~:-]{1,512}$/.test(rkey)) throw new Error("Invalid configuration record key.");
    return this.validateRecord({ ...result, value: record }, space, collection, rkey);
  }

  getDelegationToken(): Promise<string> {
    this.delegationRequest ??= this.requestDelegationToken().finally(() => { this.delegationRequest = undefined; });
    return this.delegationRequest;
  }

  private async requestDelegationToken(): Promise<string> {
    const space = await this.requireSpace();
    const result = await this.request("com.atproto.space.getDelegationToken", { space });
    if (typeof result.token !== "string" || !result.token || result.token.length > 32_768)
      throw new Error("Invalid Personal Space delegation token.");
    return result.token;
  }

  /** Raw private reads for append-only journals; never consults the public repository. */
  async getRecord<T = unknown>(collection: string, rkey: string): Promise<PersonalSpaceRecord<T> | null> {
    return this.read<T>(await this.requireSpace(), collection, rkey);
  }

  async listRecords(collection: string, cursor?: string): Promise<{ records: PersonalSpaceRecord<Record<string, unknown>>[]; cursor?: string }> {
    const space = await this.requireSpace();
    let result: Record<string, unknown>;
    try {
      result = await this.request("com.atproto.space.listRecords", { space, repo: this.session.did, collection, limit: 100, ...(cursor ? { cursor } : {}) });
    } catch (error) {
      if (!cursor && error instanceof PersonalSpaceRequestError && error.code === "RepoNotFound") return { records: [] };
      throw error;
    }
    if (!Array.isArray(result.records) || result.records.length > 100 || result.cursor !== undefined && typeof result.cursor !== "string")
      throw new Error("Invalid Personal Space page.");
    const records = result.records.map((item: unknown) => {
      if (!item || typeof item !== "object" || !("collection" in item) || item.collection !== collection || !("rkey" in item) ||
        typeof item.rkey !== "string" || !/^[A-Za-z0-9._~:-]{1,512}$/.test(item.rkey) || item.rkey === "." || item.rkey === "..")
        throw new Error("Invalid Personal Space record key.");
      return this.validateRecord<Record<string, unknown>>({ ...item, uri: `${space}/${this.session.did}/${collection}/${item.rkey}` }, space, collection, item.rkey);
    });
    return { records, ...(result.cursor ? { cursor: result.cursor as string } : {}) };
  }

  /** Strict create protects immutable journal entries from retries and concurrent writers. */
  async createRecord(collection: string, rkey: string, record: unknown): Promise<{ uri: string; cid: string }> {
    const space = await this.requireSpace();
    const result = await this.request("com.atproto.space.createRecord", { space, repo: this.session.did, collection, rkey, record }, true);
    const checked = this.validateRecord({ ...result, value: record }, space, collection, rkey);
    return { uri: checked.uri, cid: checked.cid };
  }

  async putRecord<T>(collection: string, rkey: string, record: T): Promise<PersonalSpaceRecord<T> | undefined> {
    const space = await this.ensure();
    if (!space) return undefined;
    const result = await this.request("com.atproto.space.putRecord", { space, repo: this.session.did, collection, rkey, record }, true);
    return this.validateRecord<T>({ ...result, value: record }, space, collection, rkey);
  }
}

const clients = new WeakMap<OAuthSession, PersonalSpaceClient>();
export function personalSpaceClient(session: OAuthSession): PersonalSpaceClient {
  let client = clients.get(session);
  if (!client) { client = new PersonalSpaceClient(session); clients.set(session, client); }
  return client;
}

/** Accept only the current account's exact public singleton or its typed personal Space. */
export function ownsPreferenceRecord(record: { uri: string; space?: string }, viewerDid?: string): boolean {
  if (!viewerDid) return false;
  const space = `at:space/${viewerDid}/${PERSONAL_SPACE_TYPE}/self`;
  return record.space === undefined
    ? record.uri === `at://${viewerDid}/app.thesocialwire.preferences/self`
    : record.space === space && record.uri === `${space}/${viewerDid}/app.thesocialwire.preferences/self`;
}
