import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SidebarMediaSection } from "@/components/AppSidebar/SidebarMediaSection";
import { SidebarProvider } from "@/components/ui/sidebar";
import * as Mobile from "@/hooks/use-mobile";

afterEach(() => {
  cleanup();
  mock.restore();
});

it("groups Streams, Minis, and Podcasts in Media and respects individual visibility controls", () => {
  spyOn(Mobile, "useIsMobile").mockReturnValue(false);
  const navigate = mock((href: string) => href);
  const menu = (showPodcasts: boolean, pathname = "/podcasts/shows", showStreams = true, showMinis = true) => (
    <SidebarProvider>
      <SidebarMediaSection showStreams={showStreams} showMinis={showMinis} showPodcasts={showPodcasts} pathname={pathname} onNavigate={navigate} />
    </SidebarProvider>
  );
  const view = render(menu(true));
  const media = within(screen.getByRole("list", { name: "Media" }));
  expect(screen.queryByText("Listen")).toBeNull();
  const [streams, minis, podcasts] = media.getAllByRole("button");
  expect(streams.textContent).toBe("Streams");
  expect(minis.textContent).toBe("Minis");
  expect(podcasts.textContent).toBe("Podcasts");
  expect(podcasts.getAttribute("aria-current")).toBe("page");
  fireEvent.click(streams);
  fireEvent.click(minis);
  fireEvent.click(podcasts);
  expect(navigate.mock.calls).toEqual([["/media/streams"], ["/media/minis"], ["/podcasts"]]);
  view.rerender(menu(false, "/media/streams"));
  expect(streams.getAttribute("aria-current")).toBe("page");
  expect(media.queryByText("Podcasts")).toBeNull();
  view.rerender(menu(true, "/media/minis", false, true));
  expect(media.queryByText("Streams")).toBeNull();
  expect(media.getByText("Minis").closest("button")?.getAttribute("aria-current")).toBe("page");
  view.rerender(menu(false, "/podcasts", false, false));
  expect(screen.queryByText("Media")).toBeNull();
});
