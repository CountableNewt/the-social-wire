import type { Agent } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { personalSpaceClient, PERSONAL_CONFIGURATION_COLLECTIONS } from "./personalSpaceClient";

export { PERSONAL_CONFIGURATION_COLLECTIONS } from "./personalSpaceClient";
type PublicRepository = Agent["api"]["com"]["atproto"]["repo"];

/** Keep public publishing on repo APIs; portable personal configuration uses Spaces. */
export function personalConfigurationRepository(session: OAuthSession, publicRepo: PublicRepository): Pick<PublicRepository, "getRecord" | "listRecords" | "createRecord" | "putRecord" | "deleteRecord"> {
  const client = personalSpaceClient(session);
  const privateCollection = async (repo: string, collection: string) => {
    if (!PERSONAL_CONFIGURATION_COLLECTIONS.includes(collection as typeof PERSONAL_CONFIGURATION_COLLECTIONS[number])) return false;
    if (repo !== session.did) throw new Error("Configuration belongs to a different account.");
    return client.migrateCollection(collection, { retryCleanup: false });
  };
  return {
    getRecord: async (params, options) => {
      if (!params || !await privateCollection(params.repo, params.collection)) return publicRepo.getRecord(params, options);
      const record = await client.getRecord<Record<string, unknown>>(params.collection, params.rkey);
      if (!record) throw Object.assign(new Error("Configuration record not found."), { error: "RecordNotFound", status: 404 });
      return { success: true, headers: {}, data: record };
    },
    listRecords: async (params, options) => {
      if (!params || !await privateCollection(params.repo, params.collection)) return publicRepo.listRecords(params, options);
      const page = await client.listRecords(params.collection, params.cursor);
      return { success: true, headers: {}, data: page };
    },
    createRecord: async (params, options) => {
      if (!params || !await privateCollection(params.repo, params.collection)) return publicRepo.createRecord(params, options);
      const data = params.rkey ? await client.createRecord(params.collection, params.rkey, params.record) : await client.createAutoRecord(params.collection, params.record);
      return { success: true, headers: {}, data };
    },
    putRecord: async (params, options) => {
      if (!params || !await privateCollection(params.repo, params.collection)) return publicRepo.putRecord(params, options);
      const data = await client.putRecord(params.collection, params.rkey, params.record);
      if (!data) throw new Error("Personal Space is no longer available.");
      return { success: true, headers: {}, data };
    },
    deleteRecord: async (params, options) => {
      if (!params || !await privateCollection(params.repo, params.collection)) return publicRepo.deleteRecord(params, options);
      await client.deleteRecord(params.collection, params.rkey);
      return { success: true, headers: {}, data: {} };
    },
  };
}

export async function preparePersonalConfiguration(
  session: OAuthSession,
  onProgress?: (completed: number, total: number) => void,
): Promise<string | undefined> {
  const client = personalSpaceClient(session);
  if (!await client.ensure()) return undefined;
  const total = PERSONAL_CONFIGURATION_COLLECTIONS.length;
  onProgress?.(0, total);
  for (const [index, collection] of PERSONAL_CONFIGURATION_COLLECTIONS.entries()) {
    await client.migrateCollection(collection, { retryCleanup: false });
    onProgress?.(index + 1, total);
  }
  return client.getDelegationToken();
}
