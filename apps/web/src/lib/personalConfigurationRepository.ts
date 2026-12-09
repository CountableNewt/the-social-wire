import type { Agent } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { personalSpaceClient, PERSONAL_CONFIGURATION_COLLECTIONS } from "./personalSpaceClient";

export { PERSONAL_CONFIGURATION_COLLECTIONS } from "./personalSpaceClient";
type PublicRepository = Agent["api"]["com"]["atproto"]["repo"];
const privateCursorPrefix = "socialwire-private:";
const publicCursorPrefix = "socialwire-public:";
const MAX_TRACKED_CURSORS = 32;

function encodePhaseCursor(prefix: string, token: string, cursor: string): string {
  return `${prefix}${token}:${cursor}`;
}

function decodePhaseCursor(rawCursor: string, prefix: string): { token?: string; cursor?: string } {
  const rest = rawCursor.slice(prefix.length);
  const match = /^(t\d+):(.*)$/.exec(rest);
  if (match) {
    return { token: match[1], cursor: match[2] || undefined };
  }
  return { cursor: rest || undefined };
}

/** Old clients stored some folders and subscriptions privately. Keep their location on edit. */
export function personalConfigurationRepository(session: OAuthSession, publicRepo: PublicRepository): Pick<PublicRepository, "getRecord" | "listRecords" | "createRecord" | "putRecord" | "deleteRecord"> {
  const client = personalSpaceClient(session);
  const publicKeysByToken = new Map<string, Set<string>>();
  let nextTokenId = 0;

  function rememberPublicKeys(token: string, keys: Set<string>) {
    publicKeysByToken.delete(token);
    publicKeysByToken.set(token, keys);
    if (publicKeysByToken.size > MAX_TRACKED_CURSORS) {
      const oldest = publicKeysByToken.keys().next().value;
      if (oldest !== undefined) publicKeysByToken.delete(oldest);
    }
  }

  function isConfiguration(repo: string, collection: string) {
    if (!PERSONAL_CONFIGURATION_COLLECTIONS.some(value => value === collection)) return false;
    if (repo !== session.did) throw new Error("Configuration belongs to a different account.");
    return true;
  }
  async function publicRecord(repo: string, collection: string, rkey: string) {
    try { return await publicRepo.getRecord({ repo, collection, rkey }); }
    catch (error) {
      if ((error as { error?: string }).error === "RecordNotFound") return undefined;
      throw error;
    }
  }
  return {
    getRecord: async (params, options) => {
      if (!params || !isConfiguration(params.repo, params.collection)) return publicRepo.getRecord(params, options);
      const published = await publicRecord(params.repo, params.collection, params.rkey);
      if (published) return published;
      const record = await client.ensure() && await client.getRecord<Record<string, unknown>>(params.collection, params.rkey);
      if (!record) throw Object.assign(new Error("Configuration record not found."), { error: "RecordNotFound", status: 404 });
      return { success: true, headers: {}, data: record };
    },
    listRecords: async (params, options) => {
      if (!params || !isConfiguration(params.repo, params.collection)) return publicRepo.listRecords(params, options);
      let token: string | undefined;
      let publicKeys: Set<string> | undefined;
      let privateCursor: string | undefined;

      if (!params.cursor?.startsWith(privateCursorPrefix)) {
        const decoded = params.cursor?.startsWith(publicCursorPrefix)
          ? decodePhaseCursor(params.cursor, publicCursorPrefix)
          : { cursor: params.cursor };
        token = decoded.token ?? `t${++nextTokenId}`;
        publicKeys = (decoded.token ? publicKeysByToken.get(decoded.token) : undefined) ?? new Set<string>();
        const page = await publicRepo.listRecords({ ...params, cursor: decoded.cursor }, options);
        for (const row of page.data.records) {
          const rkey = row.uri.split("/").at(-1);
          if (rkey) publicKeys.add(rkey);
        }
        if (page.data.cursor) {
          rememberPublicKeys(token, publicKeys);
          return { ...page, data: { ...page.data, cursor: encodePhaseCursor(publicCursorPrefix, token, page.data.cursor) } };
        }
        if (!await client.ensure()) {
          publicKeysByToken.delete(token);
          return page;
        }
        if (page.data.records.length) {
          rememberPublicKeys(token, publicKeys);
          return { ...page, data: { ...page.data, cursor: encodePhaseCursor(privateCursorPrefix, token, "") } };
        }
      } else {
        const decoded = decodePhaseCursor(params.cursor, privateCursorPrefix);
        token = decoded.token;
        privateCursor = decoded.cursor;
        publicKeys = token ? publicKeysByToken.get(token) : undefined;
      }

      const page = await client.listRecords(params.collection, privateCursor, params.limit);
      let records;
      if (publicKeys !== undefined) {
        records = page.records.filter(row => {
          const rkey = row.uri.split("/").at(-1);
          return !rkey || !publicKeys.has(rkey);
        });
      } else {
        records = [];
        for (const row of page.records) {
          if (!await publicRecord(params.repo, params.collection, row.uri.split("/").at(-1)!)) records.push(row);
        }
      }

      if (page.cursor) {
        if (token && publicKeys) rememberPublicKeys(token, publicKeys);
        const nextCursor = token && publicKeys
          ? encodePhaseCursor(privateCursorPrefix, token, page.cursor)
          : privateCursorPrefix + page.cursor;
        return { success: true, headers: {}, data: { records, cursor: nextCursor } };
      }
      if (token) publicKeysByToken.delete(token);
      return { success: true, headers: {}, data: { records } };
    },
    createRecord: (params, options) => {
      if (params) isConfiguration(params.repo, params.collection);
      return publicRepo.createRecord(params, options);
    },
    putRecord: async (params, options) => {
      if (params && isConfiguration(params.repo, params.collection) && !await publicRecord(params.repo, params.collection, params.rkey)
        && await client.ensure() && await client.getRecord(params.collection, params.rkey)) {
        const data = await client.putRecord(params.collection, params.rkey, params.record);
        if (!data) throw new Error("Personal Space is no longer available.");
        return { success: true, headers: {}, data };
      }
      return publicRepo.putRecord(params, options);
    },
    deleteRecord: async (params, options) => {
      if (params && isConfiguration(params.repo, params.collection) && await client.ensure() && await client.getRecord(params.collection, params.rkey)) {
        // A public duplicate remains readable if its deletion fails after the private copy was removed.
        await client.deleteRecord(params.collection, params.rkey);
        if (!await publicRecord(params.repo, params.collection, params.rkey)) return { success: true, headers: {}, data: {} };
      }
      return publicRepo.deleteRecord(params, options);
    },
  };
}

export async function preparePersonalConfiguration(session: OAuthSession): Promise<string | undefined> {
  const client = personalSpaceClient(session);
  return await client.ensure() ? client.getDelegationToken() : undefined;
}
