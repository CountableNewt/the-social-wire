import { afterEach, expect, it, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SidebarSettingsLink } from "@/components/AppSidebar/SidebarSettingsLink";
import { SidebarMenu, SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import * as Mobile from "@/hooks/use-mobile";

afterEach(cleanup);

function Menu({ pathname }: { pathname: string }) {
  const { openMobile, setOpenMobile } = useSidebar();
  return <>
    <button onClick={() => setOpenMobile(true)}>{openMobile ? "Open" : "Closed"}</button>
    <SidebarMenu><SidebarSettingsLink pathname={pathname} /></SidebarMenu>
  </>;
}

it("links to account settings, closes the mobile sidebar, and highlights only the settings page", () => {
  const mobile = spyOn(Mobile, "useIsMobile").mockReturnValue(true);
  try {
    const view = render(<SidebarProvider><Menu pathname="/me" /></SidebarProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Closed" }));
    const link = screen.getByRole("link", { name: "Settings" });
    expect(link.classList.contains("data-active:border-(--purple-border)")).toBe(true);
    expect(link.getAttribute("href")).toBe("/me/settings");
    expect(link.getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
    link.addEventListener("click", event => event.preventDefault());
    fireEvent.click(link);
    expect(screen.getByRole("button", { name: "Closed" })).toBeTruthy();
    view.rerender(<SidebarProvider><Menu pathname="/me/settings" /></SidebarProvider>);
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("aria-current")).toBe("page");
  } finally {
    mobile.mockRestore();
  }
});
