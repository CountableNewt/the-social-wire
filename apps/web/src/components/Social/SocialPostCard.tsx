"use client";

import { bridgedPostRecord } from "./bridgedPostRecord";
import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { SocialListeningStatus } from "./SocialListeningStatus";
import { SocialRelationshipBadge } from "./SocialRelationshipBadge";
import { validateSocialPostRecord } from "@/lib/socialPostRecord";
import { CachedImage } from "@/components/shared/CachedImage";
import { ProfileDisplayName } from "@/components/shared/ProfileDisplayName";

import type { ReactNode } from "react";
import {
  AppBskyEmbedRecord,
  AppBskyEmbedRecordWithMedia,
  AppBskyFeedDefs,
  AppBskyFeedPost,
  moderateProfile,
  type ModerationOpts,
} from "@atproto/api";
import { moderateSocialPost } from "./socialModeration";
import { socialModerationScope } from "@/lib/socialQueryScope";
import { SocialContentWarning } from "./SocialContentWarning";
import { SocialPostEmbed } from "./SocialPostEmbed";
import { SocialRichText } from "./SocialRichText";
import { SocialPostCashtagCard } from "./Markets/SocialPostCashtagCard";
import { SocialReplyLabel } from "./SocialReplyLabel";
import { SocialAttributionChip } from "./SocialAttributionChip";
import { SocialQuoteAttribution } from "./SocialQuoteAttribution";
import { SocialPostLabels } from "./SocialPostLabels";
import { SocialPostTimestamp } from "./SocialPostTimestamp";
import { socialHttpsUrl, socialPostUrl } from "./socialUrls";
import { SocialProfileLink } from "./SocialProfileLink";
import { socialReplyMetadata } from "@/lib/socialReplyMetadata";
import { isSocialInteractionHidden } from "@/lib/socialInteractionModeration";
import { useManagedSocialPost } from "@/hooks/useManagedSocialPost";
import { SocialPostEditHistory } from "./SocialPostEditHistory";

export function SocialPostCard({
  item,
  moderation,
  onOpen,
  actions,
  detailedTimestamp = false,
  onOpenPost,
  embedded = false,
  showListening = true,
  analyticsSurface = "social-feed",
}: {
  item: AppBskyFeedDefs.FeedViewPost;
  moderation: ModerationOpts;
  onOpen?: () => void;
  actions?: ReactNode;
  detailedTimestamp?: boolean;
  onOpenPost?: (post: AppBskyFeedDefs.PostView) => void;
  embedded?: boolean;
  showListening?: boolean;
  analyticsSurface?: "social-feed" | "post-viewer" | "messages";
}) {
  const terms = useSocialTerminology();
  const post = useManagedSocialPost(item.post, moderation.userDid);
  if (!post) return <p role="status" className="rounded-2xl border p-4 text-sm text-muted-foreground">{terms.post} Deleted</p>;
  const reply = socialReplyMetadata(item);
  if (isSocialInteractionHidden({ ...item, post, reply }, moderation)) return null;
  const record = validateSocialPostRecord(post.record);
  const decision = moderateSocialPost(post, moderation);
  const content = decision.ui("contentList");
  if (content.filter) return null;
  if (!record.success)
    return (
      <article className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">
        {terms.post} unavailable.
      </article>
    );
  const displayRecord = bridgedPostRecord(record.value);
  const author = moderateProfile(post.author, moderation);
  const avatar = author.ui("avatar");
  const identity = author.ui("displayName");
  const media = decision.ui("contentMedia");
  const warningKey = `${post.uri}:${post.cid}:${JSON.stringify([post.labels, post.author.labels, post.author.viewer])}:${socialModerationScope(moderation)}`;
  const href = socialPostUrl(post.uri);
  const image =
    avatar.blur || avatar.filter || avatar.noOverride
      ? undefined
      : socialHttpsUrl(post.author.avatar);
  const name =
    identity.blur || identity.filter || identity.noOverride
      ? "Account"
      : post.author.displayName || post.author.handle;
  const repost = AppBskyFeedDefs.isReasonRepost(item.reason)
    ? item.reason.by
    : undefined;
  const reposter = repost ? moderateProfile(repost, moderation) : undefined;
  const reposterIdentity = reposter?.ui("displayName");
  const reposterList = reposter?.ui("profileList");
  const showReposter = repost && ![reposterList, reposterIdentity].some(ui => ui?.filter || ui?.blur || ui?.noOverride);
  const quotedRecord: AppBskyEmbedRecord.View["record"] | undefined = AppBskyEmbedRecord.isView(post.embed)
    ? post.embed.record
    : AppBskyEmbedRecordWithMedia.isView(post.embed)
      ? post.embed.record.record
      : undefined;
  const quotedPost = AppBskyEmbedRecord.validateViewRecord(quotedRecord);
  const hasQuotedPost =
    !media.blur && !media.filter && !media.noOverride &&
    quotedPost.success && AppBskyFeedPost.isRecord(quotedPost.value.value);
  const timestamp = Number.isNaN(Date.parse(record.value.createdAt)) ? post.indexedAt : record.value.createdAt;
  const date = new Date(timestamp);
  return (
    <SocialContentWarning key={warningKey} decision={content} label="Post">
    <article data-analytics-subject={post.uri} data-analytics-surface={analyticsSurface} className={`flex min-w-0 shrink-0 flex-col gap-3 text-card-foreground ${onOpen ? "cursor-pointer" : ""} ${embedded ? "" : "rounded-2xl border bg-card p-4"}`}
      onClick={onOpen ? event => {
        const target = event.target;
        if (target instanceof Element && event.currentTarget.contains(target) && !target.closest('a, button, input, video, audio') && !window.getSelection()?.toString()) { event.stopPropagation(); onOpen(); }
      } : undefined}>
      {repost ? (
        <SocialAttributionChip reason="repost" label={showReposter ? "Reposted by" : "Reposted by an account"} moderation={moderation} author={showReposter ? repost : undefined} />
      ) : null}
      {reply ? (
        <SocialReplyLabel reply={reply} moderation={moderation} onOpenPost={onOpenPost} />
      ) : null}
      {hasQuotedPost ? (
        <SocialQuoteAttribution quote={quotedPost.value} moderation={moderation} onOpenPost={onOpenPost} />
      ) : null}
      <div data-social-feed-section="author" className="flex items-center gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <SocialProfileLink actor={post.author.did} aria-label={`Open Profile: ${name}`} className="inline-flex shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-ring">{image ? (
            <CachedImage
              src={image}
              alt=""
              width={40}
              height={40}
              loading="lazy"
              className="size-10 shrink-0 rounded-full object-cover"
            />
          ) : (
            <span
              className="size-10 shrink-0 rounded-full bg-muted"
              aria-hidden="true"
            />
          )}</SocialProfileLink>
          <div className="flex min-w-0 flex-col items-start">
            <div className="flex max-w-full items-start gap-1.5">
              <SocialProfileLink
                actor={post.author.did}
                className="block max-w-full truncate text-sm font-semibold hover:underline"
              >
                <ProfileDisplayName name={name} subject={!identity.blur && !identity.filter && !identity.noOverride ? post.author : undefined} pronouns={!identity.blur && !identity.filter && !identity.noOverride ? post.author.pronouns : undefined} />
              </SocialProfileLink>
              {showListening && !detailedTimestamp ? <SocialListeningStatus did={post.author.did} decision={author} compact /> : null}
            </div>
            {!identity.blur && !identity.filter && !identity.noOverride ? (
              <div className="flex max-w-full items-center gap-1.5">
                <SocialProfileLink actor={post.author.did} className="block max-w-full truncate text-xs text-muted-foreground hover:underline">
                  @{post.author.handle}
                </SocialProfileLink>
                <SocialRelationshipBadge actor={post.author} viewerDid={moderation.userDid} />
              </div>
            ) : null}
          </div>
        </div>
        {!detailedTimestamp ? <SocialPostTimestamp timestamp={timestamp} /> : null}
      </div>
      {showListening && detailedTimestamp ? <SocialListeningStatus did={post.author.did} decision={author} className="self-start" /> : null}
      <SocialPostLabels post={post} moderation={moderation} />
      <div data-social-feed-section="body" className="min-w-0"><SocialRichText record={displayRecord} markdown={displayRecord === record.value} cashtags /></div>
      <SocialPostEditHistory record={post.record} />
      {post.embed ? <div data-social-feed-section="embed" className="min-w-0">{
        <SocialContentWarning decision={media} label="Media">
          <SocialPostEmbed recordEmbed={record.value.embed} authorDid={post.author.did} videoTitle={displayRecord.text} videoAuthor={name} embed={post.embed} moderation={moderation} onOpenPost={onOpenPost} />
        </SocialContentWarning>
      }</div> : <div data-social-feed-section="cashtags" className="min-w-0 empty:hidden"><SocialPostCashtagCard text={displayRecord.text} /></div>}
      {detailedTimestamp && !Number.isNaN(date.getTime()) ? (
        <time className="text-xs text-muted-foreground" dateTime={date.toISOString()}>{date.toLocaleString()}</time>
      ) : null}
      {href ? <a href={href} aria-label={`Open ${terms.post}`} onClick={onOpen ? event => { event.preventDefault(); onOpen(); } : undefined} className="sr-only focus:not-sr-only focus:rounded focus:px-2 focus:text-primary">Open {terms.post}</a> : null}
      {actions ? <div data-social-feed-section="actions" className="min-w-0">{actions}</div> : null}
    </article>
    </SocialContentWarning>
  );
}
