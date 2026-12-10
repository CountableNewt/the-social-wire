import { HOSTED_STREAMPLACE, streamplacePublicJSON } from "./streamplaceNode";
import { socialHttpsUrl } from "@/components/Social/socialUrls";
import { isValidDid, isValidHandle } from "@atproto/syntax";

export type StreamPreviewChannel = {
  handle: string;
  title: string;
  did?: string;
  poster?: string;
  activity?: string;
  viewers?: number;
  displayName?: string;
  avatar?: string;
  startedAt?: string;
  tags?: string[];
};
export type LiveStreamChannel = StreamPreviewChannel & { did: string };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export function parseStreamplaceDirectory(value: unknown): LiveStreamChannel[] {
  const records = object(value).streams;
  if (!Array.isArray(records)) throw new Error("Streamplace returned an invalid live directory.");
  const streams = new Map<string, LiveStreamChannel>();
  for (const item of records) {
    const { author, record, viewerCount } = object(item);
    const { did, handle, displayName, avatar } = object(author);
    const { title, activity, endedAt, tags, createdAt } = object(record);
    if (typeof did !== "string" || !isValidDid(did) || endedAt || streams.has(did)) continue;
    const label = typeof handle === "string" && isValidHandle(handle) && handle !== "handle.invalid" ? handle : did;
    const { name, label: activityLabel } = object(activity);
    const activityName = typeof name === "string" ? name : typeof activityLabel === "string" ? activityLabel.replaceAll("_", " ") : undefined;
    const viewers = object(viewerCount).count;
    streams.set(did, {
      did, handle: label, title: typeof title === "string" && title.trim() ? title.trim() : label,
      displayName: typeof displayName === "string" ? displayName.trim() : undefined,
      avatar: socialHttpsUrl(avatar),
      startedAt: typeof createdAt === "string" && Number.isFinite(Date.parse(createdAt)) ? createdAt : undefined,
      tags: Array.isArray(tags) ? [...new Set(tags.filter((tag): tag is string => typeof tag === "string" && !!tag.trim()))].slice(0, 10) : undefined,
      poster: `${HOSTED_STREAMPLACE}/api/playback/${encodeURIComponent(did)}/stream.jpg`,
      activity: activityName,
      viewers: typeof viewers === "number" && Number.isSafeInteger(viewers) && viewers >= 0 ? viewers : undefined,
    });
  }
  return [...streams.values()];
}

export async function getLiveStreams(signal?: AbortSignal) {
  const data = await streamplacePublicJSON(HOSTED_STREAMPLACE, "/xrpc/place.stream.live.getLiveUsers?limit=100", signal);
  return parseStreamplaceDirectory(data);
}
