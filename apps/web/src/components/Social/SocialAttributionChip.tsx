import type { ReactNode } from "react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { SocialActionGlyph } from "./SocialActionGlyph";
import { SocialAttributionAvatar } from "./SocialAttributionAvatar";
import { socialPostUrl } from "./socialUrls";

export function SocialAttributionChip({ reason, label, author, moderation, children, post, onOpenPost }: {
  reason: "reply" | "quote" | "repost";
  label: string;
  author?: AppBskyFeedDefs.PostView["author"];
  moderation: ModerationOpts;
  children?: ReactNode;
  post?: AppBskyFeedDefs.PostView;
  onOpenPost?: (post: AppBskyFeedDefs.PostView) => void;
}) {
  const style = "inline-flex w-fit max-w-full items-center gap-1.5 self-start rounded-full border border-(--purple-border) bg-(--purple-surface) px-2 py-1 text-xs text-(--purple-foreground) [&_[data-pronouns]]:text-inherit [&_[data-pronouns]]:[font:inherit]";
  const content = <>
    <SocialActionGlyph reason={reason} />
    <span className={author ? "shrink-0" : "min-w-0 truncate"}>{label}{children ? " " : ""}</span>
    {author && <SocialAttributionAvatar author={author} moderation={moderation} size={18} />}
    {children && <span className="min-w-0 truncate">{children}</span>}
  </>;
  const href = post && socialPostUrl(post.uri);
  if (post && href) return <a aria-label={author ? `${label} @${author.handle}` : label} className={style + " hover:underline"} href={href} onClick={onOpenPost ? event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpenPost(post);
  } : undefined}>{content}</a>;
  return <p className={style}>{content}</p>;
}
