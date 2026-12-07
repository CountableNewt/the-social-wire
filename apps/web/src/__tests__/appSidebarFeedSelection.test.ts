import { describe, expect, it } from "bun:test";

import {
  currentAppSidebarFeed,
  sidebarFeedDataNeeds,
  isAllFeedRouteSelected,
} from "@/components/AppSidebar/appSidebarFeedSelection";

import { DEFAULT_FEED_DISPLAY_PREFERENCES } from "@/lib/feedPreferences";

describe("app sidebar feed selection", () => {
  it("recognizes Social without selecting reader Following", () => {
    expect(currentAppSidebarFeed({ pathname: "/social", feedParam: "at://did:plc:alice/app.bsky.feed.generator/news", folderParam: null, publicationTab: "following" })).toBe("social");
    expect(currentAppSidebarFeed({ pathname: "/social/profile/alice", feedParam: null, folderParam: null, publicationTab: "subscribed" })).toBe("social");
    expect(currentAppSidebarFeed({ pathname: "/socialized", feedParam: null, folderParam: null, publicationTab: "following" })).toBeNull();
    expect(isAllFeedRouteSelected({ pathname: "/social", sourceParam: null, folderParam: null })).toBe(false);
  });
  it("keeps Read Later selected while browsing a saved source", () => {
    expect(
      currentAppSidebarFeed({
        pathname: "/saved",
        feedParam: null,
        folderParam: null,
        publicationTab: "subscribed",
      }),
    ).toBe("readLater");
    expect(
      isAllFeedRouteSelected({
        pathname: "/saved",
        sourceParam: "example.com",
        folderParam: null,
      }),
    ).toBe(false);
  });

  it("keeps Subscribed selected while browsing a folder", () => {
    expect(
      currentAppSidebarFeed({
        pathname: "/read",
        feedParam: null,
        folderParam: "engineering",
        publicationTab: "following",
      }),
    ).toBe("subscribed");
    expect(
      isAllFeedRouteSelected({
        pathname: "/read",
        sourceParam: null,
        folderParam: "engineering",
      }),
    ).toBe(false);
  });

  it("keeps the active publication tab selected on publication routes", () => {
    expect(
      currentAppSidebarFeed({
        pathname: "/read/at%3A%2F%2Fdid%3Aplc%3Aexample",
        feedParam: null,
        folderParam: null,
        publicationTab: "following",
      }),
    ).toBe("following");
    expect(
      isAllFeedRouteSelected({
        pathname: "/read/at%3A%2F%2Fdid%3Aplc%3Aexample",
        sourceParam: null,
        folderParam: null,
      }),
    ).toBe(false);
  });

  it("selects All only on an aggregate feed route", () => {
    expect(
      currentAppSidebarFeed({
        pathname: "/read",
        feedParam: "following",
        folderParam: null,
        publicationTab: "subscribed",
      }),
    ).toBe("following");
    expect(
      isAllFeedRouteSelected({
        pathname: "/read",
        sourceParam: null,
        folderParam: null,
      }),
    ).toBe(true);
  });

});

it("does not select retired Media routes", () => {
  const state = { feedParam: null, folderParam: null, publicationTab: "subscribed" as const };
  expect(currentAppSidebarFeed({ ...state, pathname: "/media/photos" })).toBeNull();
  expect(currentAppSidebarFeed({ ...state, pathname: "/media/short-videos" })).toBeNull();
});

it("reserves article prefetch for reader routes and loads saved lists only where needed", () => {
  const hiddenCounts = { ...DEFAULT_FEED_DISPLAY_PREFERENCES, feedsWithUnreadCounts: [] };
  expect(sidebarFeedDataNeeds("/social/messages", false, hiddenCounts)).toEqual({
    prefetchReader: false, needsSaved: false, needsArchive: false, archiveRail: false, savedRail: false,
  });
  expect(sidebarFeedDataNeeds("/read/news", true, hiddenCounts).prefetchReader).toBe(true);
  expect(sidebarFeedDataNeeds("/saved", true, hiddenCounts).needsSaved).toBe(true);
  expect(sidebarFeedDataNeeds("/archive", true, hiddenCounts).needsArchive).toBe(true);
  expect(sidebarFeedDataNeeds("/social", false, DEFAULT_FEED_DISPLAY_PREFERENCES).needsSaved).toBe(true);
});
