import { feedDisplaysUnreadCount, type FeedDisplayPreferences, type ReaderNavigationFeed } from "@/lib/feedPreferences";
import type { PublicationTab } from "./appSidebarConstants";

export function currentAppSidebarFeed({
  pathname,
  feedParam,
  folderParam,
  publicationTab,
}: {
  pathname: string;
  feedParam: string | null;
  folderParam: string | null;
  publicationTab: PublicationTab;
}): ReaderNavigationFeed | null {
  if (pathname === "/social" || pathname.startsWith("/social/")) return "social";
  if (pathname.startsWith("/saved")) return "readLater";
  if (pathname.startsWith("/archive")) return "archive";
  if (!pathname.startsWith("/read")) return null;
  if (folderParam) return "subscribed";
  if (feedParam === "following") return "following";
  if (feedParam === "subscribed") return "subscribed";
  return publicationTab;
}

export function isAllFeedRouteSelected({
  pathname,
  sourceParam,
  folderParam,
}: {
  pathname: string;
  sourceParam: string | null;
  folderParam: string | null;
}): boolean {
  if (pathname.startsWith("/saved") || pathname.startsWith("/archive")) {
    return !sourceParam;
  }
  return pathname === "/read" && !folderParam;
}

/** Only load lists for a visible badge or rail, and prefetch articles inside the reader. */
export function sidebarFeedDataNeeds(pathname: string, showRail: boolean, preferences: FeedDisplayPreferences) {
  const savedRail = showRail && (pathname === "/saved" || pathname.startsWith("/saved/"));
  const archiveRail = showRail && (pathname === "/archive" || pathname.startsWith("/archive/"));
  return {
    savedRail, archiveRail,
    needsSaved: savedRail || feedDisplaysUnreadCount(preferences, "readLater"),
    needsArchive: archiveRail || feedDisplaysUnreadCount(preferences, "archive"),
    prefetchReader: pathname === "/read" || pathname.startsWith("/read/"),
  };
}
