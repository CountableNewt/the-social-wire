"use client";

import { bridgedPostRecord } from "./bridgedPostRecord";
import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { SocialRelationshipBadge } from "./SocialRelationshipBadge";
import { AppBskyEmbedRecord, type AppBskyFeedDefs, type ModerationOpts, moderateProfile } from "@atproto/api";
import { validateSocialPostRecord } from "@/lib/socialPostRecord";
import { useManagedSocialPost } from "@/hooks/useManagedSocialPost";
import { moderateSocialPost } from "./socialModeration";
import { socialModerationScope } from "@/lib/socialQueryScope";
import { SocialContentWarning } from "./SocialContentWarning";
import { SocialPostEmbed } from "./SocialPostEmbed";
import { SocialRichText } from "./SocialRichText";
import { SocialPostEditHistory } from "./SocialPostEditHistory";
import { socialPostUrl } from "./socialUrls";
import { SocialProfileLink } from "./SocialProfileLink";
import { ProfileDisplayName } from "@/components/shared/ProfileDisplayName";
import { SocialAttributionAvatar } from "./SocialAttributionAvatar";
import { cn } from "@/lib/utils";

export function SocialQuotedPost({ quote, moderation, depth, onOpenPost }: {
  quote: AppBskyEmbedRecord.ViewRecord;
  moderation: ModerationOpts;
  depth: number;
  onOpenPost?: (post: AppBskyFeedDefs.PostView) => void;
}) {
  const terms = useSocialTerminology();
  const post = useManagedSocialPost({ uri: quote.uri, cid: quote.cid, author: quote.author, record: quote.value, labels: quote.labels, indexedAt: quote.indexedAt, embed: quote.embeds?.[0] }, moderation.userDid);
  if (!post) return <p className="rounded-xl border p-3 text-sm text-muted-foreground">Quoted {terms.post} Deleted</p>;
  const record = validateSocialPostRecord(post.record);
  if (!record.success)
    return (
      <p className="text-sm text-muted-foreground">
        Quoted content unavailable.
      </p>
    );
  const displayRecord = bridgedPostRecord(record.value);
  const decision = moderateSocialPost(post, moderation);
  const content = decision.ui("contentList");
  if (content.filter)
    return (
      <p className="rounded-xl border p-3 text-sm text-muted-foreground">
        Quoted content withheld.
      </p>
    );
  const profile = moderateProfile(quote.author, moderation);
  const identity = profile.ui("displayName");
  const profileList = profile.ui("profileList");
  const hideAuthor = identity.blur ||
    identity.filter ||
    identity.noOverride ||
    profileList.blur ||
    profileList.filter ||
    profileList.noOverride;
  const media = decision.ui("contentMedia");
  const href = socialPostUrl(quote.uri);
  return (
    <SocialContentWarning key={`${post.uri}:${post.cid}:${JSON.stringify([post.labels, post.author.labels, post.author.viewer])}:${socialModerationScope(moderation)}`} decision={content} label="Quoted Post">
    <blockquote className={cn("flex min-w-0 flex-col gap-2", depth === 0
      ? "rounded-xl border bg-card p-3"
      : "relative py-0.5 ps-3.5 before:pointer-events-none before:absolute before:inset-y-0 before:start-0 before:w-1 before:rounded-full before:bg-primary/40",
      onOpenPost && "cursor-pointer")} onClick={onOpenPost ? event => {
      const target = event.target;
      if (target instanceof Element && event.currentTarget.contains(target) && !target.closest('a, button, video, audio') && !window.getSelection()?.toString()) {
        event.stopPropagation(); onOpenPost(post);
      }
    } : undefined}>
      {hideAuthor ? (
        <p className="text-sm text-muted-foreground">Account</p>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <SocialAttributionAvatar author={quote.author} moderation={moderation} size={28} />
          <div className="flex min-w-0 flex-col items-start">
            <SocialProfileLink actor={quote.author.did} className="block max-w-full truncate text-sm font-medium hover:underline">
              <ProfileDisplayName name={quote.author.displayName || quote.author.handle} pronouns={quote.author.pronouns} subject={quote.author} />
            </SocialProfileLink>
            <div className="flex max-w-full items-center gap-1.5">
              <SocialProfileLink actor={quote.author.did} className="block max-w-full truncate text-xs text-muted-foreground hover:underline">
                @{quote.author.handle}
              </SocialProfileLink>
              <SocialRelationshipBadge actor={quote.author} viewerDid={moderation.userDid} />
            </div>
          </div>
        </div>
      )}
      <SocialRichText record={displayRecord} markdown={displayRecord === record.value} />
      <SocialPostEditHistory record={post.record} />
      {quote.embeds?.length ? <SocialContentWarning decision={media} label="Media">
        {quote.embeds.map((child, index) => (
          <SocialPostEmbed
            key={index}
            embed={child}
            recordEmbed={record.value.embed}
            authorDid={post.author.did}
            videoTitle={record.value.text}
            videoAuthor={hideAuthor ? "Account" : quote.author.displayName || quote.author.handle}
            moderation={moderation}
            onOpenPost={onOpenPost}
            depth={depth + 1}
          />
        ))}
      </SocialContentWarning> : null}
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onOpenPost ? event => { event.preventDefault(); event.stopPropagation(); onOpenPost(post); } : undefined}
          className="sr-only focus:not-sr-only focus:text-primary"
        >
          Open Quoted {terms.post}
        </a>
      ) : null}
    </blockquote>
    </SocialContentWarning>
  );
}
