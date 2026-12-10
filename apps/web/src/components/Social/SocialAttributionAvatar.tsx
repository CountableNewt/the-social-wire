import { moderateProfile, type AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import { CachedImage } from "@/components/shared/CachedImage";
import { cn } from "@/lib/utils";
import { socialHttpsUrl } from "./socialUrls";

export function SocialAttributionAvatar({ author, moderation, size }: {
  author: AppBskyFeedDefs.PostView["author"];
  moderation: ModerationOpts;
  size: 18 | 28;
}) {
  const avatar = moderateProfile(author, moderation).ui("avatar");
  const src = avatar.blur || avatar.filter || avatar.noOverride ? undefined : socialHttpsUrl(author.avatar);
  return (
    <span aria-hidden="true" className={cn("shrink-0 overflow-hidden rounded-full bg-muted", size === 18 ? "size-[18px]" : "size-7")}>
      {src && <CachedImage src={src} width={size} height={size} className="size-full object-cover" alt="" />}
    </span>
  );
}
