import { AppBskyRichtextFacet } from "@atproto/api";
import { compilePostText } from "@/lib/composePostText";
import { cleanEuroskyTopic, EUROSKY_TOPIC_MAX_GRAPHEMES, euroskyTopicKey, firstGraphemes } from "./topicTag";

export type EuroskyTopicDraft = {
  value: string;
  followsHashtag: boolean;
};

export const NEW_EUROSKY_TOPIC_DRAFT: EuroskyTopicDraft = {
  value: "",
  followsHashtag: true,
};

/** First hashtag in post text, skipping cashtags (`$TICKER`) and Markdown code blocks. */
export function firstPostHashtag(text: string): string | undefined {
  if (!text.includes("#")) return undefined;
  const { facets } = compilePostText(text);
  for (const facet of facets) {
    for (const feature of facet.features) {
      if (!AppBskyRichtextFacet.isTag(feature)) continue;
      const tag = feature.tag?.trim();
      if (tag && !tag.startsWith("$")) return tag;
    }
  }
  return undefined;
}

/** Keeps the topic aligned with the first hashtag while `followsHashtag` is true. */
export function followFirstPostHashtag(draft: EuroskyTopicDraft, text: string): EuroskyTopicDraft {
  if (!draft.followsHashtag) return draft;
  const hashtag = firstPostHashtag(text);
  const value = hashtag ? firstGraphemes(cleanEuroskyTopic(hashtag), EUROSKY_TOPIC_MAX_GRAPHEMES).trim() : "";
  if (value && draft.value && euroskyTopicKey(value) === euroskyTopicKey(draft.value)) {
    return draft;
  }
  if (value === draft.value) return draft;
  return { value, followsHashtag: true };
}

/** Upgrades a hashtag-derived topic to the service's canonical spelling when keys match. */
export function withKnownTopicSpelling(draft: EuroskyTopicDraft, displayName: string): EuroskyTopicDraft {
  if (!draft.followsHashtag || !draft.value) return draft;
  if (euroskyTopicKey(draft.value) !== euroskyTopicKey(displayName)) return draft;
  const normalized = firstGraphemes(cleanEuroskyTopic(displayName), EUROSKY_TOPIC_MAX_GRAPHEMES).trim();
  if (!normalized || draft.value === normalized) return draft;
  return { ...draft, value: normalized };
}

/** Seeds a starting topic (from a topic page or topic feed) unless the author already chose one. */
export function withStartingTopic(draft: EuroskyTopicDraft, displayName: string): EuroskyTopicDraft {
  if (!draft.followsHashtag) return draft;
  const value = firstGraphemes(cleanEuroskyTopic(displayName), EUROSKY_TOPIC_MAX_GRAPHEMES).trim();
  if (!euroskyTopicKey(value)) return draft;
  return chosenTopicDraft(value);
}

/** Marks the topic as explicitly typed, picked, or cleared by the author. */
export function chosenTopicDraft(value: string): EuroskyTopicDraft {
  return { value, followsHashtag: false };
}
