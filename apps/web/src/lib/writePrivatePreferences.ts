import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { QueryClient } from "@tanstack/react-query";
import { accountPreferencesQueryKey } from "@/hooks/useReadLaterPreferences";
import { COLLECTION_PREFERENCES, type PreferencesRecord } from "./pdsClient";
import { ownsPreferenceRecord, personalSpaceClient } from "./personalSpaceClient";
import { withPreferenceWriteLock } from "./preferenceWriteLock";

// A null patch accepts the authoritative value without overwriting it during migration.
export function writePrivatePreferences(
  oauth: OAuthSession,
  queries: QueryClient,
  active: () => boolean,
  patch: (current?: PreferencesRecord) => Partial<PreferencesRecord> | null,
  accept: (saved: PreferencesRecord) => void,
) {
  const did = oauth.did;
  return withPreferenceWriteLock(did, async () => {
    if (!active()) return;
    const client = personalSpaceClient(oauth);
    const previous = await client.getPreferencesIfSupported<PreferencesRecord>(COLLECTION_PREFERENCES, "self");
    if (previous === undefined || !active()) return;
    if (previous && (!previous.space || !ownsPreferenceRecord(previous, did))) return;
    const changes = patch(previous?.value);
    const now = new Date().toISOString();
    const record: PreferencesRecord = {
      $type: COLLECTION_PREFERENCES, createdAt: now, ...previous?.value, ...changes, updatedAt: now,
    };
    const saved = !changes ? previous : previous
      ? await client.putRecord(COLLECTION_PREFERENCES, "self", record)
      : { ...await client.createRecord(COLLECTION_PREFERENCES, "self", record), value: record, space: await client.ensure() };
    if (!saved?.space || !active()) return;
    const queryKey = accountPreferencesQueryKey(did);
    await queries.cancelQueries({ queryKey, exact: true });
    if (!active()) return;
    queries.setQueryData(queryKey, saved);
    accept(saved.value);
  });
}
