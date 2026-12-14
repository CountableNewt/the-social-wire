import { afterEach, beforeAll, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DEFAULT_FEED_DISPLAY_PREFERENCES } from "@/lib/feedPreferences";
import { DiscoveryFeedDisplaySettings } from "@/components/Account/DiscoveryFeedDisplaySettings";

beforeAll(() => {
  for (const name of ["HTMLElement", "HTMLInputElement", "Element", "Node", "PointerEvent"] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value: window[name] });
  }
});
const configuredPodcasts = process.env.NEXT_PUBLIC_PODCASTS_ENABLED;
afterEach(() => {
  cleanup();
  mock.restore();
  if (configuredPodcasts === undefined) delete process.env.NEXT_PUBLIC_PODCASTS_ENABLED;
  else process.env.NEXT_PUBLIC_PODCASTS_ENABLED = configuredPodcasts;
});

function setup(isPending = false) {
  const setDiscoveryFeedVisible = mock(() => undefined);
  const setNavigationVisible = mock(() => undefined);
  render(<DiscoveryFeedDisplaySettings preferences={DEFAULT_FEED_DISPLAY_PREFERENCES} isPending={isPending}
    setDiscoveryFeedVisible={setDiscoveryFeedVisible} setNavigationVisible={setNavigationVisible}
    setFeedVisible={mock()} setFeedUnreadCountVisible={mock()} setToolsSectionVisible={mock()} setToolVisible={mock()}
    savedLabel="Saved" />);
  return { setDiscoveryFeedVisible, setNavigationVisible };
}

const toggle = (name: string) => fireEvent.click(screen.getByRole("switch", { name: `Show ${name}` }));
const expand = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("discovery feed display settings", () => {
  it("controls every group, social destination, count, and available media tab", () => {
    process.env.NEXT_PUBLIC_PODCASTS_ENABLED = "false";
    const { setDiscoveryFeedVisible, setNavigationVisible } = setup();
    expand("Media");
    expect(screen.queryByRole("switch", { name: "Show Podcasts" })).toBeNull();
    toggle("Streams");
    expect(setNavigationVisible).toHaveBeenCalledWith("media:streams", false);
    toggle("Social Section");
    expect(setDiscoveryFeedVisible).toHaveBeenCalledWith("social", false);
    expand("Social");
    for (const label of ["Home", "Explore", "Messages", "Notifications", "Lists", "Feeds", "Drafts", "Bookmarks"]) {
      toggle(label);
      expect(setNavigationVisible).toHaveBeenCalledWith(`social:${label.toLowerCase()}`, false);
    }
    toggle("Notifications Count");
    toggle("Messages Count");
    expect(setNavigationVisible).toHaveBeenCalledWith("count:notifications", false);
    expect(setNavigationVisible).toHaveBeenCalledWith("count:messages", false);
    toggle("News Section");
    expect(setNavigationVisible).toHaveBeenCalledWith("section:news", false);
    expand("News");
    toggle("The Wire");
    expect(setNavigationVisible).toHaveBeenCalledWith("topic:wire", false);
  });

  it("offers a Podcasts switch where podcasts are enabled", () => {
    process.env.NEXT_PUBLIC_PODCASTS_ENABLED = "true";
    const { setDiscoveryFeedVisible } = setup();
    expand("Media");
    toggle("Podcasts");
    expect(setDiscoveryFeedVisible).toHaveBeenCalledWith("podcasts", false);
  });

  it("disables every active discovery control while preferences are saving", () => {
    const { setDiscoveryFeedVisible, setNavigationVisible } = setup(true);
    expand("Social");
    toggle("Social Section");
    toggle("Home");
    expect(setDiscoveryFeedVisible).not.toHaveBeenCalled();
    expect(setNavigationVisible).not.toHaveBeenCalled();
  });
});
