import { getSession, getStoredOAuthDid } from "./auth";
import { personalSpaceClient, PersonalSpaceRequestError, type PersonalSpaceClient } from "./personalSpaceClient";
import { withPreferenceWriteLock } from "./preferenceWriteLock";
import { isReaderFeedPosition, type ReaderFeedPosition } from "./readerFeedPosition";
import type { PreferencesRecord } from "./pdsClient";

const collection = "app.thesocialwire.preferences";
const keys = new Set(["subscribedAll", "subscribedUnread", "followingAll", "followingUnread"]);

async function privateClient(did: string) {
  const session = await getSession();
  if (!session || session.did !== did) throw new Error("Feed position account changed.");
  return personalSpaceClient(session);
}

export async function readRemoteFeedPositions(did: string): Promise<Record<string, ReaderFeedPosition>> {
  const client = await privateClient(did);
  const current = await client.getPreferencesIfSupported<PreferencesRecord>(collection, "self");
  return Object.fromEntries(Object.entries(current?.value.feedPositions ?? {})
    .filter(([key, value]) => keys.has(key) && isReaderFeedPosition(value)));
}

export async function writeRemoteFeedPosition(did: string, key: string, position: ReaderFeedPosition): Promise<void> {
  if (!keys.has(key) || !isReaderFeedPosition(position)) return;
  await withPreferenceWriteLock(did, async () => {
    const client = await privateClient(did);
    await mergePrivateFeedPosition(client, key, position, () => getStoredOAuthDid() === did);
  });
}

export async function mergePrivateFeedPosition(
  client: Pick<PersonalSpaceClient, "getPreferencesIfSupported" | "putRecord" | "createRecord">,
  key: string,
  position: ReaderFeedPosition,
  isCurrentAccount: () => boolean,
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await client.getPreferencesIfSupported<PreferencesRecord>(collection, "self");
    if (current === undefined || !isCurrentAccount()) return;
    const previous = current?.value.feedPositions?.[key];
    if (isReaderFeedPosition(previous) && Date.parse(previous.updatedAt) >= Date.parse(position.updatedAt)) return;
    const now = new Date().toISOString();
    const record = {
      $type: collection, createdAt: now, ...current?.value, updatedAt: now,
      feedPositions: { ...current?.value.feedPositions, [key]: position },
    };
    if (current) {
      await client.putRecord(collection, "self", record);
      return;
    }
    try {
      await client.createRecord(collection, "self", record);
      return;
    } catch (error) {
      if (!(error instanceof PersonalSpaceRequestError && error.code === "RecordAlreadyExists" && attempt === 0)) throw error;
    }
  }
}
