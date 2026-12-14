"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { moderateProfile, type AppBskyEmbedRecord, type AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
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
  const identity = post && moderateProfile(post.author, moderation);
  const visible = post && content && identity && ![content, identity.ui("profileList"), identity.ui("displayName")].some(ui => ui.blur || ui.filter || ui.noOverride) ? post : undefined;
  return <SocialAttributionChip reason="quote" label={`Quoted ${terms.post}`} author={visible?.author} moderation={moderation} post={visible} onOpenPost={onOpenPost} />;
}
