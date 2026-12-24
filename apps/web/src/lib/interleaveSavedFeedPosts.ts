import type { SocialFeedItem } from "./socialFeedGrouping";

/** Grouping keeps Following first so it wins URI collisions with saved feeds. */
export function interleaveSavedFeedPosts(grouped: SocialFeedItem[]): SocialFeedItem[] {
  const firstSaved = grouped.findIndex(item => item.sourceFeed);
  if (firstSaved < 0) return grouped;
  const result: SocialFeedItem[] = [];
  let nextSaved = firstSaved;
  for (let index = 0; index < firstSaved; index++) {
    result.push(grouped[index]);
    if ((index + 1) % 4 === 0 && nextSaved < grouped.length) result.push(grouped[nextSaved++]);
  }
  return result;
}
