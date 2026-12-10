import type { OAuthSession } from "@atproto/oauth-client-browser";
import { personalSpaceClient } from "@/lib/personalSpaceClient";
import type {
  PodcastProgressRecord, PodcastQueueItem, PodcastSettingsRecord, PodcastSubscription, PodcastSubscriptionRecord,
} from "./types";

export const PODCAST_SUBSCRIPTION = "app.thesocialwire.podcast.subscription";
export const PODCAST_PROGRESS = "app.thesocialwire.podcast.progress";
export const PODCAST_SETTINGS = "app.thesocialwire.podcast.settings";
export const MAX_PODCAST_QUEUE = 200;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** Lowercase, unpadded RFC 4648 base32 of SHA-256 (52 characters), shared with iOS. */
export async function podcastRecordKey(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  let bits = 0, buffer = 0, output = "";
  for (const byte of digest) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) { output += BASE32[(buffer >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) output += BASE32[(buffer << (5 - bits)) & 31];
  return output;
}

/** Public shows key by catalog ID; private feeds key by their URL so re-adding one is idempotent. */
export function subscriptionKeySource(record: Pick<PodcastSubscriptionRecord, "kind" | "showId" | "feedUrl">): string {
  return record.kind === "public" && record.showId ? `show|${record.showId}` : `private|${record.feedUrl}`;
}

export const DEFAULT_PODCAST_SETTINGS: Omit<PodcastSettingsRecord, "updatedAt"> = {
  $type: PODCAST_SETTINGS, playbackRate: 100, skipSilence: false, skipForwardSeconds: 30, skipBackSeconds: 15, queue: [],
};

function validSubscription(value: Record<string, unknown>): value is PodcastSubscriptionRecord {
  return value.$type === PODCAST_SUBSCRIPTION && (value.kind === "public" || value.kind === "private") &&
    typeof value.feedUrl === "string" && typeof value.title === "string" && typeof value.createdAt === "string" &&
    (value.kind === "private" || typeof value.showId === "string");
}

/** Every podcast subscription in the viewer's personal Space, oldest first. */
export async function listPodcastSubscriptions(session: OAuthSession): Promise<PodcastSubscription[]> {
  const client = personalSpaceClient(session);
  const result: PodcastSubscription[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const { records, cursor: next } = await client.listRecords(PODCAST_SUBSCRIPTION, cursor, 100);
    for (const record of records) {
      const rkey = record.uri.split("/").at(-1)!;
      if (validSubscription(record.value)) result.push({ ...record.value, rkey });
    }
    if (!next || seen.has(next)) break;
    seen.add(next);
    cursor = next;
  }
  return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function savePodcastSubscription(session: OAuthSession, record: Omit<PodcastSubscriptionRecord, "$type" | "createdAt">): Promise<PodcastSubscription> {
  const value: PodcastSubscriptionRecord = { $type: PODCAST_SUBSCRIPTION, ...record, createdAt: new Date().toISOString() };
  const rkey = await podcastRecordKey(subscriptionKeySource(value));
  const saved = await personalSpaceClient(session).putRecord(PODCAST_SUBSCRIPTION, rkey, value);
  if (!saved) throw new Error("Podcasts Require A Personal Space On Your PDS.");
  return { ...value, rkey };
}

export async function deletePodcastSubscription(session: OAuthSession, rkey: string): Promise<void> {
  await personalSpaceClient(session).deleteRecord(PODCAST_SUBSCRIPTION, rkey);
}

export async function readPodcastProgress(session: OAuthSession, episodeId: string): Promise<PodcastProgressRecord | null> {
  const record = await personalSpaceClient(session).getRecord<PodcastProgressRecord>(PODCAST_PROGRESS, await podcastRecordKey(episodeId));
  const value = record?.value;
  return value && value.episodeId === episodeId && Number.isSafeInteger(value.positionMs) ? value : null;
}

/** Recent progress, newest first, for resume and played badges. */
export async function listPodcastProgress(session: OAuthSession, maximum = 500): Promise<PodcastProgressRecord[]> {
  const client = personalSpaceClient(session);
  const rows: PodcastProgressRecord[] = [];
  let cursor: string | undefined;
  while (rows.length < maximum) {
    const { records, cursor: next } = await client.listRecords(PODCAST_PROGRESS, cursor, 100);
    for (const record of records) {
      const value = record.value as Partial<PodcastProgressRecord>;
      if (value.$type === PODCAST_PROGRESS && typeof value.episodeId === "string" && Number.isSafeInteger(value.positionMs)) rows.push(value as PodcastProgressRecord);
    }
    if (!next || next === cursor) break;
    cursor = next;
  }
  return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function writePodcastProgress(session: OAuthSession, progress: Omit<PodcastProgressRecord, "$type" | "updatedAt">): Promise<PodcastProgressRecord> {
  const value: PodcastProgressRecord = {
    $type: PODCAST_PROGRESS, ...progress,
    positionMs: Math.max(0, Math.round(progress.positionMs)),
    ...(progress.durationMs !== undefined ? { durationMs: Math.max(0, Math.round(progress.durationMs)) } : {}),
    updatedAt: new Date().toISOString(),
  };
  await personalSpaceClient(session).putRecord(PODCAST_PROGRESS, await podcastRecordKey(progress.episodeId), value);
  return value;
}

export async function readPodcastSettings(session: OAuthSession): Promise<PodcastSettingsRecord> {
  const record = await personalSpaceClient(session).getRecord<PodcastSettingsRecord>(PODCAST_SETTINGS, "self");
  return normalizeSettings(record?.value);
}

export function normalizeSettings(value: Partial<PodcastSettingsRecord> | undefined | null): PodcastSettingsRecord {
  const rate = Number.isSafeInteger(value?.playbackRate) ? Math.min(300, Math.max(50, value!.playbackRate!)) : DEFAULT_PODCAST_SETTINGS.playbackRate;
  const seconds = (raw: unknown, fallback: number) => Number.isSafeInteger(raw) && (raw as number) >= 5 && (raw as number) <= 120 ? raw as number : fallback;
  const queue = Array.isArray(value?.queue)
    ? value!.queue.filter((item): item is PodcastQueueItem => !!item && typeof item.episodeId === "string" && typeof item.showId === "string").slice(0, MAX_PODCAST_QUEUE)
    : [];
  return {
    $type: PODCAST_SETTINGS, playbackRate: rate, skipSilence: value?.skipSilence === true, queue,
    skipForwardSeconds: seconds(value?.skipForwardSeconds, 30), skipBackSeconds: seconds(value?.skipBackSeconds, 15),
    updatedAt: typeof value?.updatedAt === "string" ? value.updatedAt : new Date(0).toISOString(),
  };
}

export async function writePodcastSettings(session: OAuthSession, settings: Omit<PodcastSettingsRecord, "$type" | "updatedAt">): Promise<PodcastSettingsRecord> {
  const value = normalizeSettings({ ...settings, updatedAt: new Date().toISOString() });
  value.updatedAt = new Date().toISOString();
  await personalSpaceClient(session).putRecord(PODCAST_SETTINGS, "self", value);
  return value;
}
