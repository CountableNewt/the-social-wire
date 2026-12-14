import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";

const settingsAnchors = {
  "#podcasts": "podcasts",
  "#settings": "reading",
  "#social-terminology": "appearance",
  "#read-history": "storage",
  "#private-content": "storage",
  "#opml-import": "storage",
  "#social-moderation": "moderation",
  "#appview": "account",
} as const;

export function settingsCategoryForHash(hash: string) {
  if (hash === "#podcasts" && !podcastsEnabled()) return undefined;
  return Object.hasOwn(settingsAnchors, hash)
    ? settingsAnchors[hash as keyof typeof settingsAnchors]
    : undefined;
}
