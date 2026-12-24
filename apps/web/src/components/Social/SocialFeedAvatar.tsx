"use client";

/* eslint-disable @next/next/no-img-element -- Cached PDS avatars preserve publisher formats. */

import { useState } from "react";
import { List, Rss, Users } from "lucide-react";
import { useCachedImageUrl } from "@/hooks/useCachedImageUrl";
import { safeSocialFeedAvatarUrl, type SocialFeed } from "@/lib/blueskySocialClient";

export function SocialFeedAvatar({ feed, compact = false }: { feed: SocialFeed; compact?: boolean }) {
  const source = feed.kind === "following" ? undefined : safeSocialFeedAvatarUrl(feed.avatar);
  const { objectUrl, failed } = useCachedImageUrl(source);
  const [failedObjectUrl, setFailedObjectUrl] = useState<string>();
  const Icon = feed.kind === "following" ? Users : feed.kind === "list" ? List : Rss;
  return <span aria-hidden="true" className={`flex shrink-0 items-center justify-center overflow-hidden ${compact ? "size-[18px] rounded-full" : "size-7 rounded-md"}`}>
    {objectUrl && !failed && failedObjectUrl !== objectUrl ? <img
      src={objectUrl}
      alt=""
      className="size-full object-cover"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailedObjectUrl(objectUrl)}
    /> : <Icon className="size-4" />}
  </span>;
}
