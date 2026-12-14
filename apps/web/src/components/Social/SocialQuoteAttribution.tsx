"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import type { AppBskyEmbedRecord, AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { useManagedSocialPost } from "@/hooks/useManagedSocialPost";
import { SocialAttributionChip } from "./SocialAttributionChip";
import { moderateSocialPost } from "./socialModeration";

export function SocialQuoteAttribution({ quote, moderation, onOpenPost }: {
  quote: AppBskyEmbedRecord.ViewRecord;
  moderation: ModerationOpts;
  onOpenPost?: (post: AppBskyFeedDefs.PostView) => void;
}) {
  const terms = useSocialTerminology();
  const post = useManagedSocialPost({
    uri: quote.uri, cid: quote.cid, author: quote.author, record: quote.value,
    indexedAt: quote.indexedAt, labels: quote.labels, embed: quote.embeds?.[0],
  }, moderation.userDid);
  const content = post && moderateSocialPost(post, moderation).ui("contentList");
  const visible = post && content && !content.blur && !content.filter && !content.noOverride ? post : undefined;
  return <SocialAttributionChip reason="quote" label={`Quoted ${terms.post}`} author={visible?.author} moderation={moderation} post={visible} onOpenPost={onOpenPost}>
    {visible && <strong>@{visible.author.handle}</strong>}
  </SocialAttributionChip>;
}
