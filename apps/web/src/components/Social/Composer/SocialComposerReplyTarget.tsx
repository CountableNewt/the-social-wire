"use client";

import { moderateProfile, type AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import { Avatar } from "@/components/shared/Avatar";
import { socialHttpsUrl } from "../socialUrls";

/**
 * Renders the post being replied to ABOVE the composer, connected downward
 * via a straight rounded thread spine to mirror feed layout.
 */
export function SocialComposerReplyTarget({
  post,
  moderation,
}: {
  post: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
}) {
  const profileMod = moderateProfile(post.author, moderation);
  const nameUi = profileMod.ui("displayName");
  const avatarUi = profileMod.ui("avatar");
  const hideIdentity = nameUi.filter || nameUi.blur || nameUi.noOverride;
  const hideAvatar = avatarUi.filter || avatarUi.blur || avatarUi.noOverride;
  const displayName = hideIdentity ? "Account" : post.author.displayName || `@${post.author.handle}`;
  const handle = hideIdentity ? undefined : `@${post.author.handle}`;
  const text = typeof (post.record as { text?: unknown })?.text === "string"
    ? String((post.record as { text: string }).text)
    : "";

  return (
    <div data-composer-reply-target="" className="grid min-w-0 grid-cols-[1.875rem_minmax(0,1fr)] gap-2.5">
      <div className="flex flex-col items-center gap-1.5">
        <Avatar src={hideAvatar ? undefined : socialHttpsUrl(post.author.avatar)} alt="" size={30} />
        <div aria-hidden="true" className="min-h-4 w-0.5 flex-1 rounded-full bg-border" />
      </div>
      <div className="min-w-0 pb-2">
        <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs">
          <span className="truncate font-semibold text-foreground">{displayName}</span>
          {handle ? <span className="truncate text-muted-foreground">{handle}</span> : null}
        </div>
        {text ? (
          <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
            {text}
          </p>
        ) : null}
      </div>
    </div>
  );
}
