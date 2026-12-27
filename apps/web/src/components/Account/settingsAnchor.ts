
const settingsAnchors = {
  "#podcasts": "podcasts",
  "#settings": "reading",
  "#social-terminology": "appearance",
  "#read-history": "storage",
  "#private-content": "storage",
  "#opml-import": "storage",
  "#social-moderation": "moderation",
  "#moderated-accounts": "moderation",
  "#home-account-switcher": "account",
  "#appview": "account",
} as const;

export function settingsCategoryForHash(hash: string) {
  return Object.hasOwn(settingsAnchors, hash)
    ? settingsAnchors[hash as keyof typeof settingsAnchors]
    : undefined;
}
