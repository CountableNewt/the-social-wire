import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SidebarProvider } from "@/components/ui/sidebar";
import StreamsPage from "@/app/media/streams/page";
import * as viewport from "@/hooks/use-mobile";
import * as directory from "@/hooks/useLiveStreams";

afterEach(cleanup);

it("distinguishes loading, an empty directory, and a failed refresh", () => {
  const refetch = mock(() => Promise.resolve());
  const state = { isPending: true, isSuccess: false, isFetching: true, isError: false, data: [], refetch };
  const mobile = spyOn(viewport, "useIsMobile").mockReturnValue(false);
  const hook = spyOn(directory, "useLiveStreams").mockImplementation(() => state as unknown as ReturnType<typeof directory.useLiveStreams>);
  try {
    const page = () => <SidebarProvider><StreamsPage /></SidebarProvider>;
    const view = render(page());
    expect(screen.getByRole("status").textContent).toContain("Loading");
    Object.assign(state, { isPending: false, isSuccess: true, isFetching: false });
    view.rerender(page());
    expect(screen.getByText("No streams are live right now.")).toBeTruthy();
    Object.assign(state, { isSuccess: false, isError: true });
    view.rerender(page());
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh Streams" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  } finally {
    hook.mockRestore();
    mobile.mockRestore();
  }
});
