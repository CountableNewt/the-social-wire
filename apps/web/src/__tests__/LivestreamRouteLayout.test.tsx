import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as Auth from "@/hooks/useAuth";
import * as Mobile from "@/hooks/use-mobile";
import * as Navigation from "next/navigation";
import * as Sidebar from "@/components/AppSidebar/AppSidebar";
import LivestreamPage from "@/app/livestream/page";
import * as Workspace from "@/components/Livestream/LivestreamWorkspace";
import LivestreamLayout from "@/app/livestream/layout";
import MediaLayout from "@/app/media/layout";

const restores: (() => void)[] = [];
let authState: ReturnType<typeof Auth.useAuth>;
const replace = mock(() => {});
const push = mock(() => {});
beforeEach(() => {

  replace.mockClear(); push.mockClear();
  authState = { session: null, isLoading: false } as ReturnType<typeof Auth.useAuth>;
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => authState);
  const router = spyOn(Navigation, "useRouter").mockReturnValue({ push, replace } as unknown as ReturnType<typeof Navigation.useRouter>);
  const mobile = spyOn(Mobile, "useIsMobile").mockReturnValue(false);
  restores.push(() => auth.mockRestore(), () => router.mockRestore(), () => mobile.mockRestore());
});
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });

test("waits for account restoration before redirecting signed-out visitors", async () => {
  authState = { session: null, isLoading: true } as ReturnType<typeof Auth.useAuth>;
  const { rerender } = render(<LivestreamLayout><p>Workspace Content</p></LivestreamLayout>);
  expect(screen.getByRole("status").textContent).toBe("Loading Livestream…");
  expect(replace).not.toHaveBeenCalled();
  expect(screen.queryByText("Workspace Content")).toBeNull();
  authState = { session: null, isLoading: false } as ReturnType<typeof Auth.useAuth>;
  await act(async () => { rerender(<LivestreamLayout><p>Workspace Content</p></LivestreamLayout>); });
  expect(replace).toHaveBeenCalledWith("/login");
  expect(screen.queryByText("Workspace Content")).toBeNull();
});

test("uses the shared bounded sidebar shell for an authenticated workspace and retains reader navigation", async () => {
  authState = { session: { did: "did:plc:alice" }, isLoading: false } as ReturnType<typeof Auth.useAuth>;
  const sidebar = spyOn(Sidebar, "AppSidebar").mockImplementation(({ showPublicationsRail, onSelectPub }) => <nav aria-label="Test Sidebar" data-rail={String(showPublicationsRail)}><button onClick={() => onSelectPub?.("at://did:plc:alice/site.standard.publication/p")}>Open Publication</button></nav>);
  restores.push(() => sidebar.mockRestore());
  await act(async () => { render(<LivestreamLayout><p>Workspace Content</p></LivestreamLayout>); });
  expect(screen.getByRole("navigation", { name: "Test Sidebar" }).getAttribute("data-rail")).toBe("false");
  const content = screen.getByText("Workspace Content");
  expect(content.closest('[data-slot="sidebar-inset"]')).not.toBeNull();
  expect(content.closest('[data-slot="sidebar-wrapper"]')?.className).toContain("overflow-hidden");
  expect(replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Open Publication" }));
  expect(push).toHaveBeenCalledWith("/read/at%3A%2F%2Fdid%3Aplc%3Aalice%2Fsite.standard.publication%2Fp");
});

test("Livestream route renders its workspace without publishing or generating a key", () => {
  const workspace = spyOn(Workspace, "LivestreamWorkspace").mockImplementation(() => <section aria-label="Livestream Workspace">Broadcast Setup</section>);
  restores.push(() => workspace.mockRestore());
  render(<LivestreamPage />);
  expect(screen.getByRole("region", { name: "Livestream Workspace" }).textContent).toBe("Broadcast Setup");
  expect(workspace).toHaveBeenCalledTimes(1);
});

test("the Streams route requires a session before opening the public directory in the workspace", () => {
  render(<MediaLayout><p>Streams directory</p></MediaLayout>);
  expect(replace).toHaveBeenCalledWith("/login");
  expect(screen.queryByText("Streams directory")).toBeNull();
});
