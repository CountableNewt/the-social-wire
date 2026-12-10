const ARTICLE_TAG_DELIMITER = /[,\s]/;
const ARTICLE_TAG_SPLIT = /[,\s]+/;
const ARTICLE_TAG_TRAILING_DELIMITER = /[,\s]$/;

export function normalizeArticleTags(tags: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const value of tags) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

export function hasArticleTagDelimiter(value: string): boolean {
  return ARTICLE_TAG_DELIMITER.test(value);
}

export function splitArticleTagInput(value: string): string[] {
  return normalizeArticleTags(value.split(ARTICLE_TAG_SPLIT));
}

export function appendArticleTags(existing: readonly string[], additions: readonly string[]): string[] {
  return normalizeArticleTags([...existing, ...additions]);
}

export function consumeDelimitedArticleTags(raw: string): { committed: string[]; remainder: string } {
  if (!hasArticleTagDelimiter(raw)) return { committed: [], remainder: raw };
  const parts = raw.split(ARTICLE_TAG_SPLIT);
  if (ARTICLE_TAG_TRAILING_DELIMITER.test(raw)) {
    return { committed: normalizeArticleTags(parts), remainder: "" };
  }
  const remainder = parts.pop() ?? "";
  return { committed: normalizeArticleTags(parts), remainder };
}
