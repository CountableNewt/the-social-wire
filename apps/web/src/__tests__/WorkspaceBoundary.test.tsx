import { afterEach, expect, spyOn, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import * as Navigation from "next/navigation";
import { useEffect, type ReactNode } from "react";
import * as Shortcuts from "@/contexts/KeyboardShortcutsContext";
import * as Auth from "@/hooks/useAuth";
import * as Publications from "@/contexts/PublicationSidebarContext";
import * as Reader from "@/contexts/ReadRouteContext";
import { WorkspaceBoundary } from "@/components/WorkspaceBoundary";

afterEach(cleanup);

test("signed-in navigation retains sidebar bootstrap and read sync, isolated by viewer", async () => {
  let pathname = "/topics";
  let did = "did:plc:one";
  const counts = { sidebar: 0, reader: 0 };
  function instrument(name: keyof typeof counts) {
    return function InstrumentedProvider({ children }: { children: ReactNode }) {
      useEffect(() => { counts[name]++; }, []);
      return <div data-testid={name}>{children}</div>;
    };
  }
  const spies = [
    spyOn(Shortcuts, "KeyboardShortcutsProvider").mockImplementation(({ children }) => <>{children}</>),
    spyOn(Navigation, "usePathname").mockImplementation(() => pathname),
    spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did }, isLoading: false, getOAuthSession: () => null }) as ReturnType<typeof Auth.useAuth>),
    spyOn(Publications, "PublicationSidebarProvider").mockImplementation(instrument("sidebar")),
    spyOn(Reader, "ReadRouteProvider").mockImplementation(instrument("reader")),
  ];
  try {
    const route = () => <WorkspaceBoundary><main>{pathname}</main></WorkspaceBoundary>;
    const view = render(route());
    await screen.findByTestId("reader");
    for (pathname of ["/read", "/social/messages", "/topics"]) {
      view.rerender(route());
      expect(screen.getByTestId("sidebar").textContent).toBe(pathname);
      expect(screen.getByTestId("reader").textContent).toBe(pathname);
      expect(counts).toEqual({ sidebar: 1, reader: 1 });
    }
    did = "did:plc:two";
    view.rerender(route());
    expect(counts).toEqual({ sidebar: 2, reader: 2 });
    pathname = "/login";
    view.rerender(route());
    expect(screen.queryByTestId("reader")).toBeNull();
    expect(screen.queryByTestId("sidebar")).toBeNull();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});
