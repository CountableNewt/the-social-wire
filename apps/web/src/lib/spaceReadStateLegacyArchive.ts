import { MANIFEST_COLLECTION, ReadStateError, recordCID, type RepositoryRecord, type Reference } from "@samclemente/social-wire-read-state";
import type { PersonalSpaceClient } from "./personalSpaceClient";

/** Read only archived legacy data; never restore it as public authority. */
export async function spaceLegacyRecord(client: PersonalSpaceClient, viewer: string,
  reference: Reference): Promise<RepositoryRecord | null> {
  const prefix = `at://${viewer}/`, suffix = reference.uri.slice(prefix.length), parts = suffix.split("/");
  if (!reference.uri.startsWith(prefix) || parts.length !== 2) throw new ReadStateError("invalid_reference");
  const [collection, rkey] = parts;
  const direct = await client.getRecord(collection, rkey);
  if (direct && direct.cid === reference.cid && await recordCID(direct.value) === reference.cid) return { ...direct, uri: reference.uri };
  // Conflicting destination records are preserved; the exact retired source
  // lives in the content-addressed migration archive instead.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${reference.uri}\n${reference.cid}`));
  const key = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  const archived = await client.getRecord("app.thesocialwire.migrationRecord", key);
  const value = archived?.value as { source?: Reference; value?: unknown } | undefined;
  if (archived && archived.cid !== await recordCID(archived.value)) throw new ReadStateError("invalid_cid");
  if (value?.source?.uri === reference.uri && value.source.cid === reference.cid && await recordCID(value.value) === reference.cid)
    return { ...reference, value: value.value };
  return null;
}

/** The frozen marker CID is not the original baseline source CID, so conflicts
 * at manifest/self require a bounded archive scan to locate that exact fence. */
export async function spaceFrozenManifest(client: PersonalSpaceClient, viewer: string, spaceUri: string,
  source: Reference): Promise<RepositoryRecord | null> {
  const direct = await spaceLegacyRecord(client, viewer, source);
  if (direct) return direct;
  const uri = `at://${viewer}/${MANIFEST_COLLECTION}/self`;
  const current = await client.getRecord(MANIFEST_COLLECTION, "self");
  const matches = async (candidate: unknown): Promise<boolean> => {
    const marker = candidate as { version?: number; spaceUri?: string; source?: RepositoryRecord };
    return marker?.version === 3 && marker.spaceUri === spaceUri && marker.source?.uri === source.uri
      && marker.source.cid === source.cid && await recordCID(marker.source.value) === source.cid;
  };
  if (current && current.cid === await recordCID(current.value) && await matches(current.value)) return { ...current, uri };
  const cursors = new Set<string>(); let cursor: string | undefined, count = 0;
  do {
    const page = await client.listRecords("app.thesocialwire.migrationRecord", cursor);
    if (++count > 100 || page.records.length > 100) throw new ReadStateError("size_limit");
    for (const archived of page.records) {
      if (archived.cid !== await recordCID(archived.value)) throw new ReadStateError("invalid_cid");
      const value = archived.value as { source?: Reference; value?: unknown };
      if (value.source?.uri === uri && await matches(value.value)) {
        if (value.source.cid !== await recordCID(value.value)) throw new ReadStateError("invalid_cid");
        return { uri, cid: value.source.cid, value: value.value };
      }
    }
    cursor = page.cursor;
    if (cursor && cursors.has(cursor)) throw new ReadStateError("invalid_reference");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return null;
}
