"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useSocialHomeAccount } from "@/contexts/SocialHomeAccountContext";
import { useSocialPaneFeed } from "@/contexts/SocialPaneFeedContext";
import { useBlueskySocialCatalog } from "@/hooks/useBlueskySocialCatalog";
import { SOCIAL_FOLLOWING_FEED, socialFeedHref } from "@/lib/blueskySocialClient";
import { floatingSidebarRowClassName } from "@/components/shared/floatingSidebarStyles";
import { Skeleton } from "@/components/ui/skeleton";
import { SocialFeedAvatar } from "@/components/Social/SocialFeedAvatar";

export function SocialFeeds({ onSelect }: { onSelect?: () => void }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const homeAccount = useSocialHomeAccount();
  const paneFeed = useSocialPaneFeed();
  const [navigating, startNavigation] = useTransition();
  const [destination, setDestination] = useState<string>();
  const catalog = useBlueskySocialCatalog({
    actor: paneFeed || pathname === "/social" ? homeAccount?.actorScope : undefined,
  });
  const feeds = catalog.isError ? [SOCIAL_FOLLOWING_FEED] : catalog.data?.feeds ?? [SOCIAL_FOLLOWING_FEED];
  const selectedFeed = params?.get("feed") ?? null;
  const selectedList = params?.get("list") ?? null;

  return <nav aria-label="Social Feeds" className="flex min-w-0 flex-col gap-1">
    {feeds.map(feed => {
      const href = socialFeedHref(feed);
      const pending = !paneFeed && navigating && destination === href;
      const selected = paneFeed
        ? paneFeed.feed.kind === feed.kind && paneFeed.feed.uri === feed.uri
        : pathname === "/social" && (feed.kind === "following" ? !selectedFeed && !selectedList
          : feed.kind === "feed" ? selectedFeed === feed.uri && !selectedList
            : selectedList === feed.uri && !selectedFeed);
      return <button
        key={`${feed.kind}:${feed.uri}`}
        type="button"
        aria-busy={pending || undefined}
        aria-current={selected ? "page" : undefined}
        className={`${floatingSidebarRowClassName} w-full text-left border focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${selected
          ? "border-(--purple-border) bg-(--purple-surface) text-(--purple-foreground)"
          : "border-transparent hover:bg-muted aria-busy:border-(--purple-border)"}`}
        onClick={() => {
          onSelect?.();
          if (paneFeed) {
            paneFeed.selectFeed(feed);
            return;
          }
          setDestination(href);
          startNavigation(() => router.push(href));
        }}
      >
        <SocialFeedAvatar feed={feed} />
        <span className="min-w-0 break-words [overflow-wrap:anywhere]">{feed.name}</span>
      </button>;
    })}
    {catalog.isPending ? <div role="status" aria-label="Loading Social Feeds" className="flex items-center gap-2 p-2">
      <Skeleton className="size-4" /><Skeleton className="h-4 w-28" />
    </div> : null}
    {catalog.isError ? <div className="px-2 py-1 text-xs text-muted-foreground">
      <p role="status">Couldn’t load saved feeds.</p>
      <button type="button" className="mt-2 rounded px-2 py-1 text-sm hover:bg-muted aria-busy:ring-2 aria-busy:ring-inset aria-busy:ring-ring focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" onClick={() => { void catalog.refetch(); }}>Retry</button>
    </div> : null}
  </nav>;
}
