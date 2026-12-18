import { ProfileDisplayName } from "@/components/shared/ProfileDisplayName";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { SocialActionGlyph } from "./SocialActionGlyph";
import { SocialAttributionAvatar } from "./SocialAttributionAvatar";
import { SocialProfileLink } from "./SocialProfileLink";
import { SocialRelationshipBadge } from "./SocialRelationshipBadge";
import { SocialVerificationBadge } from "./SocialVerificationBadge";
import { socialPostUrl } from "./socialUrls";

const chipColors = {
  quote: "border-violet-100 bg-violet-50/60 text-violet-700 dark:border-violet-700 dark:bg-violet-900 dark:text-violet-100",
  reply: "border-blue-100 bg-blue-50/60 text-blue-700 dark:border-blue-700 dark:bg-blue-900 dark:text-blue-100",
  repost: "border-green-100 bg-green-50/60 text-green-700 dark:border-green-700 dark:bg-green-900 dark:text-green-100",
};

export function SocialAttributionChip({ reason, label, author, moderation, post, onOpenPost }: {
  reason: "reply" | "quote" | "repost";
  label: string;
  author?: AppBskyFeedDefs.PostView["author"];
  moderation: ModerationOpts;
  post?: AppBskyFeedDefs.PostView;
  onOpenPost?: (post: AppBskyFeedDefs.PostView) => void;
}) {
  const style = `inline-flex w-fit max-w-full items-center gap-1.5 self-start rounded-2xl border px-2 py-1 text-xs ${chipColors[reason]} [&_[data-pronouns]]:text-inherit [&_[data-pronouns]]:[font:inherit]`;
  const name = author && (author.displayName?.trim() || `@${author.handle}`);
  const pronouns = author?.pronouns?.trim();
  const identity = author && name && <>
    <ProfileDisplayName name={name} pronouns={pronouns} wrap emphasizeName={reason !== "repost"} />
    <SocialVerificationBadge subject={author} actionChip />
  </>;
  const content = <>
    <SocialActionGlyph reason={reason} className="text-inherit dark:text-inherit" />
    <span className={author ? "shrink-0" : "min-w-0 truncate"}>{label}{author ? " " : ""}</span>
    {author && <SocialAttributionAvatar author={author} moderation={moderation} size={18} />}
    {author && <span className="flex min-w-0 flex-wrap items-center gap-1.5 [overflow-wrap:anywhere] [&_span:has(>[data-pronouns])]:flex-wrap [&_[data-pronouns]]:min-w-0">
      {reason === "repost" ? <>
        <SocialProfileLink actor={author.did} className="flex min-w-0 max-w-full hover:underline">{identity}</SocialProfileLink>
        <SocialRelationshipBadge inheritColor actor={author} viewerDid={moderation.userDid} />
      </> : identity}
    </span>}
  </>;
  const href = post && socialPostUrl(post.uri);
  if (post && href) return <a aria-label={[label, name, pronouns].filter(Boolean).join(" ")} className={style + " hover:underline"} href={href} onClick={onOpenPost ? event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpenPost(post);
  } : undefined}>{content}</a>;
  return <p className={style}>{content}</p>;
}
