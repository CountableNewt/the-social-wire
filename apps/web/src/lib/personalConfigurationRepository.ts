import type { Agent } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { personalSpaceClient, PERSONAL_CONFIGURATION_COLLECTIONS } from "./personalSpaceClient";

export { PERSONAL_CONFIGURATION_COLLECTIONS } from "./personalSpaceClient";
type PublicRepository = Agent["api"]["com"]["atproto"]["repo"];
const privateCursorPrefix = "socialwire-private:";
const publicCursorPrefix = "socialwire-public:";

/** Old clients stored some folders and subscriptions privately. Keep their location on edit. */
export function personalConfigurationRepository(session: OAuthSession, publicRepo: PublicRepository): Pick<PublicRepository, "getRecord" | "listRecords" | "createRecord" | "putRecord" | "deleteRecord"> {
  const client = personalSpaceClient(session);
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
      if (!params.cursor?.startsWith(privateCursorPrefix)) {
        const cursor = params.cursor?.startsWith(publicCursorPrefix) ? params.cursor.slice(publicCursorPrefix.length) : params.cursor;
        const page = await publicRepo.listRecords({ ...params, cursor }, options);
        if (page.data.cursor) return { ...page, data: { ...page.data, cursor: publicCursorPrefix + page.data.cursor } };
        if (!await client.ensure()) return page;
        if (page.data.records.length) return { ...page, data: { ...page.data, cursor: privateCursorPrefix } };
      }
      const cursor = params.cursor?.startsWith(privateCursorPrefix) ? params.cursor.slice(privateCursorPrefix.length) : undefined;
      const page = await client.listRecords(params.collection, cursor || undefined, params.limit);
      const records = [];
      for (const row of page.records) {
        if (!await publicRecord(params.repo, params.collection, row.uri.split("/").at(-1)!)) records.push(row);
      }
      return { success: true, headers: {}, data: { records, ...(page.cursor && { cursor: privateCursorPrefix + page.cursor }) } };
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
