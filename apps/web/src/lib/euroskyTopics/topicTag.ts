export const EUROSKY_TOPIC_TAG_PREFIX = "social.eurosky.topic:";

/** Writers keep topics to 40 graphemes (post lexicon allows 64, prefix takes 21). */
export const EUROSKY_TOPIC_MAX_GRAPHEMES = 40;

/** Post lexicon limits for one entry of `tags`. */
export const EUROSKY_TAG_MAX_GRAPHEMES = 64;
export const EUROSKY_TAG_MAX_BYTES = 640;
export const POST_MAX_TAGS = 8;

const graphemeSegmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
const textEncoder = new TextEncoder();

export function graphemeLength(text: string): number {
  let count = 0;
  for (const _ of graphemeSegmenter.segment(text)) count += 1;
  return count;
}

export function firstGraphemes(text: string, max: number): string {
  let out = "";
  let count = 0;
  for (const part of graphemeSegmenter.segment(text)) {
    if (count === max) break;
    out += part.segment;
    count += 1;
  }
  return out;
}

export function utf8Length(text: string): number {
  return textEncoder.encode(text).length;
}

const CONTROL = /\p{Cc}/gu;
const INVISIBLE = /(?!\u200D)\p{Cf}/gu;
const NOT_IN_KEY = /[\p{P}\p{Z}\s]/gu;

/** A topic as people see it: NFKC, single spaces, no control/invisible chars, no leading "#". */
export function cleanEuroskyTopic(input: string): string {
  return input
    .normalize("NFKC")
    .replace(CONTROL, " ")
    .replace(INVISIBLE, "")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^#+/u, "")
    .trim();
}

/** Grouping key: cleaned topic in lowercase, without punctuation or whitespace. */
export function euroskyTopicKey(topic: string): string {
  return cleanEuroskyTopic(topic)
    .toLowerCase()
    .normalize("NFKC")
    .replace(NOT_IN_KEY, "");
}

export type ParsedEuroskyTopic = {
  display: string;
  key: string;
};

/** Parses a single `tags` entry, returning null when it is not a valid Eurosky topic tag. */
export function parseEuroskyTopicTag(tag: unknown): ParsedEuroskyTopic | null {
  if (typeof tag !== "string" || !tag.startsWith(EUROSKY_TOPIC_TAG_PREFIX)) return null;
  if (utf8Length(tag) > EUROSKY_TAG_MAX_BYTES || graphemeLength(tag) > EUROSKY_TAG_MAX_GRAPHEMES) {
    return null;
  }
  const display = cleanEuroskyTopic(tag.slice(EUROSKY_TOPIC_TAG_PREFIX.length));
  const key = euroskyTopicKey(display);
  if (!display || !key) return null;
  return { display, key };
}

/** First usable topic tag in a `tags` array. */
export function euroskyTopicOfTags(tags: unknown): ParsedEuroskyTopic | null {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) {
    const topic = parseEuroskyTopicTag(tag);
    if (topic) return topic;
  }
  return null;
}

/** Only root posts carry a topic; replies ignore topic tags. */
export function euroskyTopicOfPostRecord(
  record: { tags?: unknown; reply?: unknown } | null | undefined,
): ParsedEuroskyTopic | null {
  if (!record || record.reply) return null;
  return euroskyTopicOfTags(record.tags);
}

export class EuroskyTopicError extends Error {
  readonly code: "EmptyTopic" | "TopicTooLong";

  constructor(code: "EmptyTopic" | "TopicTooLong", message: string) {
    super(message);
    this.code = code;
  }
}

/** Encodes a typed topic into its `tags` entry, throwing on empty or over-limit topics. */
export function encodeEuroskyTopicTag(input: string): string {
  const display = cleanEuroskyTopic(input);
  if (!display || !euroskyTopicKey(display)) {
    throw new EuroskyTopicError("EmptyTopic", "A topic needs at least one letter, digit, or emoji.");
  }
  const tag = `${EUROSKY_TOPIC_TAG_PREFIX}${display}`;
  if (graphemeLength(display) > EUROSKY_TOPIC_MAX_GRAPHEMES || utf8Length(tag) > EUROSKY_TAG_MAX_BYTES) {
    throw new EuroskyTopicError("TopicTooLong", `A topic has at most ${EUROSKY_TOPIC_MAX_GRAPHEMES} characters.`);
  }
  return tag;
}

/** Encodes a topic for writing, safely truncating to post tag limits (returns undefined if empty). */
export function euroskyTopicTagFor(input: string): string | undefined {
  const cleaned = cleanEuroskyTopic(input);
  if (!cleaned || !euroskyTopicKey(cleaned)) return undefined;
  let keep = Math.min(EUROSKY_TOPIC_MAX_GRAPHEMES, graphemeLength(cleaned));
  let display = firstGraphemes(cleaned, keep).trim();
  let tag = `${EUROSKY_TOPIC_TAG_PREFIX}${display}`;
  while (keep > 1 && utf8Length(tag) > EUROSKY_TAG_MAX_BYTES) {
    keep -= 1;
    display = firstGraphemes(cleaned, keep).trim();
    tag = `${EUROSKY_TOPIC_TAG_PREFIX}${display}`;
  }
  if (!display || !euroskyTopicKey(display) || utf8Length(tag) > EUROSKY_TAG_MAX_BYTES) return undefined;
  return tag;
}

/** Merges a topic tag with any unrelated existing post tags (preserving at most 8 total tags). */
export function mergeEuroskyTopicTag(existingTags: readonly string[] | undefined, topic: string | undefined): string[] | undefined {
  const preserved = (existingTags ?? []).filter(tag => !tag.startsWith(EUROSKY_TOPIC_TAG_PREFIX));
  const encoded = topic ? euroskyTopicTagFor(topic) : undefined;
  if (!encoded) return preserved.length ? preserved.slice(0, POST_MAX_TAGS) : undefined;
  return [...preserved.slice(0, POST_MAX_TAGS - 1), encoded];
}

export function socialTopicHref(topic: string): string {
  return `/social/topic?${new URLSearchParams({ topic })}`;
}
