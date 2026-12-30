"use client";

import { articleTopics, type TopicNavigation } from "@/lib/articleTopics";
import { floatingGlassClasses } from "@/components/shared/floatingChromeStyles";
import { Archive, Bookmark, Boxes, List, MessagesSquare, MoreHorizontal, Newspaper, Users, TvMinimalPlay, Headphones } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ReaderNavigationFeed } from "@/lib/feedPreferences";
import { cn } from "@/lib/utils";

const FEED_ITEMS = [
  { feed: "social", label: "Social", icon: MessagesSquare },
  { feed: "readLater", label: "Saved", icon: Bookmark },
  { feed: "archive", label: "Archive", icon: Archive },
  { feed: "subscribed", label: "Subscribed", icon: Newspaper },
  { feed: "following", label: "Following", icon: Users },
] as const;

// Keep reader destinations in primary slots; remaining destinations stay in More.
const PRIMARY_FEEDS: readonly ReaderNavigationFeed[] = ["subscribed", "following"];
const navigationButtonClass = "flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function MobileFeedNavigation({
  currentFeed,
  visibleFeeds,
  onSelect,
  readLaterLabel = "Saved",
  onOpenLists,
  topics,
  onOpenStreams,
  streamsActive = false,
  onOpenMinis,
  minisActive = false,
  onOpenPodcasts,
  podcastsActive = false,
  listsActive = false,
}: {
  currentFeed: ReaderNavigationFeed | null;
  visibleFeeds: Set<ReaderNavigationFeed>;
  onSelect: (feed: ReaderNavigationFeed) => void;
  readLaterLabel?: string;
  topics?: TopicNavigation;
  onOpenStreams?: () => void;
  streamsActive?: boolean;
  onOpenMinis?: () => void;
  minisActive?: boolean;
  onOpenPodcasts?: () => void;
  podcastsActive?: boolean;
  onOpenLists?: () => void;
  listsActive?: boolean;
}) {
  const items = FEED_ITEMS.filter(({ feed }) => visibleFeeds.has(feed));
  if (items.length === 0 && !onOpenLists && !onOpenStreams && !onOpenMinis && !topics && !onOpenPodcasts) return null;
  const orderedItems = [
    ...PRIMARY_FEEDS.flatMap((feed) => items.filter((item) => item.feed === feed)),
    ...items.filter((item) => !PRIMARY_FEEDS.includes(item.feed)),
  ];
  const primaryItems = orderedItems.slice(0, 4);
  const overflowItems = orderedItems.slice(4);
  const overflowActive = !!topics?.active || (onOpenStreams && streamsActive) || (onOpenMinis && minisActive) ||
    (onOpenPodcasts && podcastsActive) || (onOpenLists && listsActive) ||
    overflowItems.some(({ feed }) => feed === currentFeed);

  return (
    <nav
      aria-label="Feed Navigation"
      className={`${floatingGlassClasses} fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] z-40 grid px-1 md:hidden`}
      style={{ gridTemplateColumns: `repeat(${primaryItems.length + (overflowItems.length > 0 || onOpenLists || onOpenStreams || onOpenMinis || topics || onOpenPodcasts ? 1 : 0)}, minmax(0, 1fr))` }}
    >
      {primaryItems.map(({ feed, label: defaultLabel, icon: Icon }) => {
        const label = feed === "readLater" ? readLaterLabel : defaultLabel;
        const active = currentFeed === feed;
        return (
          <button
            key={feed}
            type="button"
            aria-label={label}
            aria-current={active ? "page" : undefined}
            className={cn(
              navigationButtonClass,
              active && "text-[var(--purple-foreground)]",
            )}
            onClick={() => onSelect(feed)}
          >
            <Icon className="size-5" aria-hidden="true" />
            <span className="w-full truncate text-center">{label}</span>
            <span className="h-2.5" aria-hidden="true" />
          </button>
        );
      })}
      {overflowItems.length > 0 || onOpenLists || onOpenStreams || onOpenMinis || topics || onOpenPodcasts ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="More Feeds"
            aria-current={overflowActive ? "page" : undefined}
            className={cn(navigationButtonClass, overflowActive && "text-[var(--purple-foreground)]")}
          >
            <MoreHorizontal className="size-5" aria-hidden="true" />
            <span className="w-full truncate text-center">More</span>
            <span className="h-2.5" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" className="min-w-48 max-w-[calc(100vw-1rem)]">
            {topics && (
              <>
                <DropdownMenuGroup>
                  <DropdownMenuLabel>News</DropdownMenuLabel>
                  {(topics.items ?? articleTopics).map(({ id, label, icon: Icon }) => (
                    <DropdownMenuItem key={id} aria-current={topics.active === id ? "page" : undefined}
                      className="min-h-11" onClick={() => topics.open(id)}>
                      <Icon className="size-4" aria-hidden="true" />{label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                {(onOpenStreams || onOpenMinis || onOpenPodcasts || onOpenLists || overflowItems.length > 0) && <DropdownMenuSeparator />}
              </>
            )}
            {(onOpenStreams || onOpenMinis || onOpenPodcasts) && (
              <>
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Media</DropdownMenuLabel>
                  {onOpenStreams && (
                    <DropdownMenuItem aria-current={streamsActive ? "page" : undefined} className="min-h-11" onClick={onOpenStreams}>
                      <TvMinimalPlay className="size-4" aria-hidden="true" />Streams
                    </DropdownMenuItem>
                  )}
                  {onOpenMinis && (
                    <DropdownMenuItem aria-current={minisActive ? "page" : undefined} className="min-h-11" onClick={onOpenMinis}>
                      <Boxes className="size-4" aria-hidden="true" />Minis
                    </DropdownMenuItem>
                  )}
                  {onOpenPodcasts && (
                    <DropdownMenuItem aria-current={podcastsActive ? "page" : undefined} className="min-h-11" onClick={onOpenPodcasts}>
                      <Headphones className="size-4" aria-hidden="true" />Podcasts
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
                {(onOpenLists || overflowItems.length > 0) && <DropdownMenuSeparator />}
              </>
            )}
            {onOpenLists ? <DropdownMenuItem aria-label="Lists" aria-current={listsActive ? "page" : undefined} className="min-h-11" onClick={onOpenLists}><List className="size-4" aria-hidden="true" /><span>Lists</span></DropdownMenuItem> : null}
            {overflowItems.map(({ feed, label: defaultLabel, icon: Icon }) => {
              const label = feed === "readLater" ? readLaterLabel : defaultLabel;
              return (
                <DropdownMenuItem
                  key={feed}
                  aria-label={label}
                  aria-current={currentFeed === feed ? "page" : undefined}
                  className={cn("min-h-11", currentFeed === feed && "text-[var(--purple-foreground)]")}
                  onClick={() => onSelect(feed)}
                >
                  <Icon className="size-4" aria-hidden="true" />
                  <span className="flex-1 truncate">{label}</span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </nav>
  );
}
