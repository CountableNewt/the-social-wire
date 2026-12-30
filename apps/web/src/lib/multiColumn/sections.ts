import type { MultiColumnSectionId, PaneAccountScope } from "./types";

export interface MultiColumnSectionDefinition {
  id: MultiColumnSectionId;
  label: string;
  href: string;
  supportsAccountScope: boolean;
  supportsAllAccounts: boolean;
  defaultAccountScope: PaneAccountScope;
  rightPaneLabel?: string;
}

export const MULTI_COLUMN_SECTIONS: Record<
  MultiColumnSectionId,
  MultiColumnSectionDefinition
> = {
  saved: {
    id: "saved",
    label: "Saved",
    href: "/saved",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Sources",
  },
  archive: {
    id: "archive",
    label: "Archive",
    href: "/archive",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Sources",
  },
  "social:home": {
    id: "social:home",
    label: "Home",
    href: "/social",
    supportsAccountScope: true,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Feeds",
  },
  "social:explore": {
    id: "social:explore",
    label: "Explore",
    href: "/social/explore",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Feeds",
  },
  "social:notifications": {
    id: "social:notifications",
    label: "Notifications",
    href: "/social/notifications",
    supportsAccountScope: true,
    supportsAllAccounts: true,
    defaultAccountScope: "all",
    rightPaneLabel: "Feeds",
  },
  "social:messages": {
    id: "social:messages",
    label: "Messages",
    href: "/social/messages",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Thread",
  },
  "social:bookmarks": {
    id: "social:bookmarks",
    label: "Bookmarks",
    href: "/social/bookmarks",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Feeds",
  },
  "social:drafts": {
    id: "social:drafts",
    label: "Drafts",
    href: "/social/drafts",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Feeds",
  },
  "social:lists": {
    id: "social:lists",
    label: "Lists",
    href: "/social/lists",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Feeds",
  },
  "social:feeds": {
    id: "social:feeds",
    label: "Feeds",
    href: "/social/feeds",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Feeds",
  },
  "reader:subscribed": {
    id: "reader:subscribed",
    label: "Subscribed",
    href: "/read?feed=subscribed",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Publications",
  },
  "reader:following": {
    id: "reader:following",
    label: "Following",
    href: "/read?feed=following",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Publications",
  },
  "tools:livePost": {
    id: "tools:livePost",
    label: "Live Post",
    href: "/live-post",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
    rightPaneLabel: "Events",
  },
  "tools:articles": {
    id: "tools:articles",
    label: "Articles",
    href: "/articles",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
  },
  "tools:livestream": {
    id: "tools:livestream",
    label: "Livestream",
    href: "/livestream",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
  },
  "tools:delegatedAccounts": {
    id: "tools:delegatedAccounts",
    label: "Delegated Accounts",
    href: "/brand-accounts",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
  },
  "tools:contentCalendar": {
    id: "tools:contentCalendar",
    label: "Content Calendar",
    href: "/content-calendar",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
  },
  "tools:analytics": {
    id: "tools:analytics",
    label: "Analytics",
    href: "/analytics",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
  },
  "media:podcasts": {
    id: "media:podcasts",
    label: "Podcasts",
    href: "/podcasts",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
  },
  "media:streams": {
    id: "media:streams",
    label: "Streams",
    href: "/media/streams",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
  },
  "media:minis": {
    id: "media:minis",
    label: "Minis",
    href: "/media/minis",
    supportsAccountScope: false,
    supportsAllAccounts: false,
    defaultAccountScope: "personal",
  },
};

export function isMultiColumnSectionId(
  value: unknown,
): value is MultiColumnSectionId {
  return typeof value === "string" && value in MULTI_COLUMN_SECTIONS;
}

export function getSectionDefinition(
  section: MultiColumnSectionId,
): MultiColumnSectionDefinition {
  return MULTI_COLUMN_SECTIONS[section];
}

export function sectionIdFromSocialSection(
  section: string,
): MultiColumnSectionId {
  const candidate = `social:${section}`;
  return isMultiColumnSectionId(candidate) ? candidate : "social:home";
}

export function sectionIdFromToolId(
  toolId: string,
): MultiColumnSectionId | null {
  const candidate = `tools:${toolId}`;
  return isMultiColumnSectionId(candidate) ? candidate : null;
}

/** Resolve the best matching multi-column section for the current route. */
export function sectionIdFromRoute(
  pathname: string | null,
  searchParams?: URLSearchParams | null,
): MultiColumnSectionId {
  if (!pathname) return "social:home";
  if (pathname === "/saved" || pathname.startsWith("/saved/")) return "saved";
  if (pathname === "/archive" || pathname.startsWith("/archive/")) return "archive";
  if (pathname === "/live-post" || pathname.startsWith("/live-post/")) return "tools:livePost";
  if (pathname === "/articles" || pathname.startsWith("/articles/")) return "tools:articles";
  if (pathname === "/livestream" || pathname.startsWith("/livestream/")) return "tools:livestream";
  if (pathname === "/brand-accounts" || pathname.startsWith("/brand-accounts/")) return "tools:delegatedAccounts";
  if (pathname === "/content-calendar" || pathname.startsWith("/content-calendar/")) return "tools:contentCalendar";
  if (pathname === "/analytics" || pathname.startsWith("/analytics/")) return "tools:analytics";
  if (pathname === "/podcasts" || pathname.startsWith("/podcasts/")) return "media:podcasts";
  if (pathname === "/media/streams" || pathname.startsWith("/media/streams/")) return "media:streams";
  if (pathname === "/media/minis" || pathname.startsWith("/media/minis/")) return "media:minis";
  if (pathname === "/read" || pathname.startsWith("/read/")) {
    return searchParams?.get("feed") === "following"
      ? "reader:following"
      : "reader:subscribed";
  }
  if (pathname === "/social" || pathname.startsWith("/social/")) {
    const sub = pathname.split("/")[2] || "home";
    return sectionIdFromSocialSection(sub);
  }
  return "social:home";
}
