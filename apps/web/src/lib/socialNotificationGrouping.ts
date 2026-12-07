import { notificationIdentity, notificationPostUri, type SocialNotification } from "./blueskySocialDiscoveryClient";

export type SocialNotificationGroup = {
  key: string;
  notifications: SocialNotification[];
  latest: SocialNotification;
  authors: SocialNotification["author"][];
  isRead: boolean;
};

/** Matches Bluesky: only nearby events are combined, so older activity keeps its own row. */
const GROUP_WINDOW_MS = 48 * 60 * 60 * 1000;

function notificationGroupKey(notification: SocialNotification): string {
  if (["like", "repost", "like-via-repost", "repost-via-repost"].includes(notification.reason)) {
    const subject = notificationPostUri(notification);
    // Without a usable target, combining actions could hide unrelated posts.
    return subject ? `${notification.reason}|${subject}` : `${notification.reason}:${notification.uri}`;
  }
  if (notification.reason === "follow") return "follow|follow";
  if (notification.reason === "starterpack-joined" && notification.reasonSubject) return `${notification.reason}|${notification.reasonSubject}`;
  // Posts (reply, mention, quote, subscribed-post), verification changes and
  // unknown reasons each carry their own content and must remain visible.
  return `${notification.reason}:${notification.uri}`;
}

function withinWindow(newer: SocialNotification, older: SocialNotification): boolean {
  const gap = Math.abs(Date.parse(newer.indexedAt) - Date.parse(older.indexedAt));
  return Number.isFinite(gap) && gap < GROUP_WINDOW_MS;
}

/** Preserves API encounter order; overlapping pages never duplicate an event. */
export function groupSocialNotifications(notifications: readonly SocialNotification[]): SocialNotificationGroup[] {
  const seen = new Set<string>();
  const grouped = new Map<string, SocialNotification[]>();
  const openGroup = new Map<string, string>();
  const windows = new Map<string, number>();
  for (const notification of notifications) {
    const identity = notificationIdentity(notification);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const base = notificationGroupKey(notification);
    const currentKey = openGroup.get(base);
    const current = currentKey ? grouped.get(currentKey) : undefined;
    if (current && withinWindow(current[0], notification)) {
      current.push(notification);
      continue;
    }
    const count = windows.get(base) ?? 0;
    windows.set(base, count + 1);
    const key = count ? `${base}#${count}` : base;
    grouped.set(key, [notification]);
    openGroup.set(base, key);
  }
  return [...grouped].map(([key, items]) => {
    const authors = new Map<string, SocialNotification["author"]>();
    for (const notification of items) {
      if (!authors.has(notification.author.did)) authors.set(notification.author.did, notification.author);
    }
    return {
      key,
      notifications: items,
      latest: items[0],
      authors: [...authors.values()],
      isRead: items.every(notification => notification.isRead),
    };
  });
}
