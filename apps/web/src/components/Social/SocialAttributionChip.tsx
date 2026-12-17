import { ProfileDisplayName } from "@/components/shared/ProfileDisplayName";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { SocialActionGlyph } from "./SocialActionGlyph";
import { SocialAttributionAvatar } from "./SocialAttributionAvatar";
import { SocialProfileLink } from "./SocialProfileLink";
import { SocialRelationshipBadge } from "./SocialRelationshipBadge";
import { socialPostUrl } from "./socialUrls";

const chipColors = {
  quote: "border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-200",
  reply: "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200",
  repost: "border-green-200 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-950 dark:text-green-200",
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
  const identity = author && name && <ProfileDisplayName name={name} pronouns={pronouns} wrap emphasizeName={reason !== "repost"}
    subject={reason === "repost" ? author : undefined} />;
  const content = <>
    <SocialActionGlyph reason={reason} className="text-inherit dark:text-inherit" />
    <span className={author ? "shrink-0" : "min-w-0 truncate"}>{label}{author ? " " : ""}</span>
    {author && <SocialAttributionAvatar author={author} moderation={moderation} size={18} />}
    {author && <span className="flex min-w-0 flex-wrap items-center gap-1.5 [overflow-wrap:anywhere] [&_span:has(>[data-pronouns])]:flex-wrap [&_[data-pronouns]]:min-w-0">
      {reason === "repost" ? <>
        <SocialProfileLink actor={author.did} className="flex min-w-0 max-w-full hover:underline">{identity}</SocialProfileLink>
        <SocialRelationshipBadge actor={author} viewerDid={moderation.userDid} />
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
