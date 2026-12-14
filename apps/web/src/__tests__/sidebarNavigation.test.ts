import { expect, test } from "bun:test";
import { DEFAULT_FEED_DISPLAY_PREFERENCES as defaults, feedDisplaysUnreadCount } from "@/lib/feedPreferences";
import { sidebarNavigation } from "@/lib/sidebarNavigation";

test("section visibility overrides child settings without changing them", () => {
  const preferences = { ...defaults, hiddenTools: ["section:media", "section:news", "section:lists", "section:readLater"], showSocial: false };
  const nav = sidebarNavigation(preferences);
  expect(nav.social).toEqual([]);
  expect(nav.topics).toEqual([]);
  expect(nav.feeds).toEqual([]);
  expect(nav.podcasts || nav.streams || nav.lists).toBe(false);
  expect(feedDisplaysUnreadCount(preferences, "subscribed")).toBe(false);
  expect(preferences.showPodcasts).toBe(true);
  expect(preferences.visibleFeeds).toHaveLength(4);
});

test("hidden destinations are removed in sidebar order with independent social counts", () => {
  const nav = sidebarNavigation({ ...defaults, hiddenTools: ["social:home", "count:messages", "media:streams", "topic:circle"] });
  expect(nav.social[0]?.href).toBe("/social/explore");
  expect(nav.topics.map(topic => topic.id)).toEqual(["wire", "sports", "finance"]);
  expect(nav.messagesCount).toBe(false);
  expect(nav.notificationsCount).toBe(true);
  expect(nav.streams).toBe(false);
  expect(nav.podcasts).toBe(true);
  expect(nav.lists).toBe(true);
});
