import { afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FeedSettingsSection } from "@/components/Account/FeedSettingsSection";
import * as ReadLater from "@/components/Account/ReadLaterSettingsSection";
import * as FeedPreferences from "@/hooks/useFeedDisplayPreferences";
import * as ReadLaterPreferences from "@/hooks/useReadLaterPreferences";
import { DEFAULT_FEED_DISPLAY_PREFERENCES } from "@/lib/feedPreferences";
import { findReadLaterService } from "@/lib/readLaterServices";

const setAutomaticallyMarkAsRead = mock((enabled: boolean) => { void enabled; });
const setRssArticleOpenInReader = mock((visible: boolean) => { void visible; });
const setFeedVisible = mock(() => undefined);
const setFeedUnreadCountVisible = mock(() => undefined);

beforeAll(() => {
  for (const name of ["HTMLElement", "HTMLInputElement", "Element", "Node", "PointerEvent"] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value: window[name] });
  }
});

beforeEach(() => {
  setRssArticleOpenInReader.mockClear();
  setAutomaticallyMarkAsRead.mockClear();
  setFeedVisible.mockClear();
  setFeedUnreadCountVisible.mockClear();
  spyOn(ReadLater, "ReadLaterSettingsSection").mockImplementation(() => <></>);
  spyOn(ReadLaterPreferences, "useConfiguredReadLaterService").mockReturnValue({
    isLoading: false, data: null, serviceId: "latr-link",
    service: findReadLaterService("latr-link"), sembleConnection: null,
  });
  spyOn(FeedPreferences, "useFeedDisplayPreferences").mockReturnValue({
    preferences: {
      ...DEFAULT_FEED_DISPLAY_PREFERENCES,
      rssArticleOpenMode: "reader",
      visibleFeeds: ["readLater", "archive"],
    },
    setFeedVisible, setFeedUnreadCountVisible, setNavigationVisible: () => undefined,
    setToolsSectionVisible: () => undefined, setToolVisible: () => undefined,
    setDiscoveryFeedVisible: () => undefined,
    setRssArticleOpenInReader,
    setAutomaticallyMarkAsRead,
    automaticReadReady: true,
    isLoading: false,
    isPending: false, error: null,
  });
});

afterEach(() => {
  cleanup();
  mock.restore();
});

test("Feed Display starts with six compact sections and expands to the individual tabs", () => {
  render(<FeedSettingsSection />);
  for (const name of ["Social", "Read Later", "News", "Media", "Tools", "Lists"]) {
    expect(screen.getByRole("switch", { name: `Show ${name} Section` })).toBeDefined();
  }
  expect(screen.queryByText("The Wire")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "News" }));
  for (const label of ["Subscribed", "Following", "The Wire", "Your Circle", "Finance", "Sports"]) {
    expect(screen.getByRole("switch", { name: `Show ${label}` })).toBeDefined();
  }
  fireEvent.click(screen.getByRole("button", { name: "Read Later" }));
  fireEvent.click(screen.getByRole("switch", { name: "Show Saved" }));
  expect(setFeedVisible).toHaveBeenCalledWith("readLater", false);
  fireEvent.click(screen.getByRole("switch", { name: "Show Archive" }));
  expect(setFeedVisible).toHaveBeenCalledWith("archive", false);
});

test("disables counts for explicitly hidden feeds", () => {
  render(<FeedSettingsSection />);
  fireEvent.click(screen.getByRole("button", { name: "News" }));
  fireEvent.click(screen.getByRole("switch", { name: "Show Subscribed Count" }));
  expect(setFeedUnreadCountVisible).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("switch", { name: "Show Following Count" }));
  expect(setFeedUnreadCountVisible).not.toHaveBeenCalled();
});

test("retired Finance options are absent while RSS reader preferences remain available", () => {
  render(<FeedSettingsSection />);
  expect(screen.queryByRole("switch", { name: "Hide Crypto in Finance" })).toBeNull();
  expect(screen.queryByText("Exclude cryptocurrency stories and interests from Finance.")).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Open RSS Articles in Reader" }));
  expect(setRssArticleOpenInReader).toHaveBeenCalledTimes(1);
  expect(setRssArticleOpenInReader.mock.calls[0]?.[0]).toBe(false);
});


test("reading switches have room for the 12px touch extension inside the scroll panel", () => {
  render(<FeedSettingsSection />);
  for (const name of ["Automatically Mark As Read", "Open RSS Articles in Reader"]) {
    expect(screen.getByRole("switch", { name }).closest("section")?.classList.contains("px-4")).toBe(true);
  }
});

test("automatic read marking defaults on and can be explicitly disabled", () => {
  render(<FeedSettingsSection />);
  const control = screen.getByRole("switch", { name: "Automatically Mark As Read" });
  expect(control.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(control);
  expect(setAutomaticallyMarkAsRead).toHaveBeenCalledTimes(1);
  expect(setAutomaticallyMarkAsRead.mock.calls[0]?.[0]).toBe(false);
});

test("the automatic read switch reflects a saved off value and can re-enable it", () => {
  const current = FeedPreferences.useFeedDisplayPreferences();
  spyOn(FeedPreferences, "useFeedDisplayPreferences").mockReturnValue({ ...current, preferences: { ...current.preferences, automaticallyMarkAsRead: false } });
  render(<FeedSettingsSection />);
  const control = screen.getByRole("switch", { name: "Automatically Mark As Read" });
  expect(control.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(control);
  expect(setAutomaticallyMarkAsRead.mock.calls[0]?.[0]).toBe(true);
});

test("the automatic read switch stays disabled while the account policy is unknown", () => {
  const current = FeedPreferences.useFeedDisplayPreferences();
  spyOn(FeedPreferences, "useFeedDisplayPreferences").mockReturnValue({ ...current, automaticReadReady: false });
  render(<FeedSettingsSection />);
  const control = screen.getByRole("switch", { name: "Automatically Mark As Read" });
  fireEvent.click(control);
  expect(setAutomaticallyMarkAsRead).not.toHaveBeenCalled();
});
