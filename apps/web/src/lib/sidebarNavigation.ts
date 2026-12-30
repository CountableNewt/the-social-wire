import { Bell, Bookmark, Compass, FilePenLine, House, List, MessagesSquare, Rss } from "lucide-react";
import { articleTopics } from "@/lib/articleTopics";
import { feedIsVisible, type FeedDisplayPreferences } from "@/lib/feedPreferences";

export const SOCIAL_DESTINATIONS = [
  { name: "Home", section: "home", icon: House, href: "/social" },
  { name: "Explore", section: "explore", icon: Compass, href: "/social/explore" },
  { name: "Notifications", section: "notifications", icon: Bell, href: "/social/notifications" },
  { name: "Messages", section: "messages", icon: MessagesSquare, href: "/social/messages" },
  { name: "Bookmarks", section: "bookmarks", icon: Bookmark, href: "/social/bookmarks" },
  { name: "Drafts", section: "drafts", icon: FilePenLine, href: "/social/drafts" },
  { name: "Lists", section: "lists", icon: List, href: "/social/lists" },
  { name: "Feeds", section: "feeds", icon: Rss, href: "/social/feeds" },
] as const;

// Namespaced IDs share the extensible sidebar exclusion list with legacy tool IDs.
export type NavigationID =
  | "section:readLater" | "section:news" | "section:media" | "section:lists"
  | "media:streams" | "media:minis" | "count:messages" | "count:notifications"
  | `social:${(typeof SOCIAL_DESTINATIONS)[number]["section"]}`
  | `topic:${(typeof articleTopics)[number]["id"]}`;

export function sidebarNavigation(preferences: FeedDisplayPreferences) {
  const shown = (id: NavigationID) => !preferences.hiddenTools.includes(id);
  const social = SOCIAL_DESTINATIONS.filter(item => preferences.showSocial && shown(`social:${item.section}`));
  return {
    feeds: preferences.visibleFeeds.filter(feed => feedIsVisible(preferences, feed)),
    topics: articleTopics.filter(topic => shown("section:news") && shown(`topic:${topic.id}`)),
    social,
    notificationsCount: shown("count:notifications"),
    messagesCount: shown("count:messages"),
    streams: shown("section:media") && shown("media:streams"),
    minis: shown("section:media") && shown("media:minis"),
    podcasts: shown("section:media") && preferences.showPodcasts,
    lists: shown("section:lists"),
  };
}
