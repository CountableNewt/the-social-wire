import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Navigation from "next/navigation";
import * as Auth from "@/hooks/useAuth";
import * as BrandAccounts from "@/hooks/useBrandAccounts";
import * as MobileHook from "@/hooks/use-mobile";
import {
  MultiColumnLayoutProvider,
  useMultiColumnLayout,
} from "@/contexts/MultiColumnLayoutContext";
import { SidebarLayoutsTab } from "@/components/MultiColumn/SidebarLayoutsTab";
import { MultiColumnWorkspace } from "@/components/MultiColumn/MultiColumnWorkspace";
import { SidebarProvider } from "@/components/ui/sidebar";
import { createColumnWithPane, createPane } from "@/lib/multiColumn/operations";
import { saveSavedLayouts } from "@/lib/multiColumn/storage";
import { WIDE_COLUMN_WIDTH } from "@/lib/multiColumn/types";

const viewerDid = "did:plc:viewer-multicolumn";
const restores: (() => void)[] = [];
let queryClient: QueryClient;
let mobileMode = false;

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
});
afterAll(() => {
  if (originalMatchMedia) Object.defineProperty(window, "matchMedia", originalMatchMedia);
  else Reflect.deleteProperty(window, "matchMedia");
});

beforeEach(() => {
  mobileMode = false;
  window.localStorage.clear();
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  for (const [name, value] of Object.entries({
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      const id = window.setTimeout(() => callback(Date.now()), 0);
      return id;
    },
    cancelAnimationFrame: (id: number) => window.clearTimeout(id),
    HTMLElement: window.HTMLElement,
    Node: window.Node,
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    restores.push(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }

  const spies = [
    spyOn(Navigation, "usePathname").mockReturnValue("/social"),
    spyOn(Navigation, "useSearchParams").mockReturnValue(
      new URLSearchParams() as unknown as ReturnType<typeof Navigation.useSearchParams>,
    ),
    spyOn(Navigation, "useRouter").mockReturnValue({
      push: mock(() => {}),
      replace: mock(() => {}),
      prefetch: mock(() => {}),
      back: mock(() => {}),
      forward: mock(() => {}),
      refresh: mock(() => {}),
    } as unknown as ReturnType<typeof Navigation.useRouter>),
    spyOn(Auth, "useAuth").mockReturnValue({
      session: { did: viewerDid },
      isLoading: false,
      getOAuthSession: () => undefined,
      oauthSessionReloadSeq: 0,
      signIn: async () => {},
      signOut: async () => {},
    } as unknown as ReturnType<typeof Auth.useAuth>),
    spyOn(BrandAccounts, "useBrandAccounts").mockReturnValue([]),
    spyOn(MobileHook, "useIsMobile").mockImplementation(() => mobileMode),
  ];
  for (const spy of spies) restores.push(() => spy.mockRestore());
});

afterEach(() => {
  cleanup();
  while (restores.length > 0) restores.pop()?.();
  queryClient.clear();
});

function TestHarness() {
  const layout = useMultiColumnLayout();
  return (
    <div>
      <SidebarLayoutsTab />
      <div data-testid="active-flag">{layout.isMultiColumnActive ? "multi" : "single"}</div>
      <div data-testid="col-count">{layout.columns.length}</div>
      <div data-testid="first-width">{layout.columns[0]?.width ?? 0}</div>
      {layout.isMultiColumnActive ? <MultiColumnWorkspace /> : null}
    </div>
  );
}

describe("MultiColumnWorkspace & SidebarLayoutsTab", () => {
  it("opens saved layouts from the Layouts picker and hands off cleanly below 768px without mutating desktop widths", async () => {
    saveSavedLayouts(window.localStorage, viewerDid, [
      {
        id: "lay_live",
        name: "Live Coverage",
        updatedAt: Date.now(),
        columns: [
          createColumnWithPane(createPane("tools:livePost"), WIDE_COLUMN_WIDTH),
          createColumnWithPane(createPane("social:home"), 420),
        ],
      },
    ]);

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <MultiColumnLayoutProvider>
            <TestHarness />
          </MultiColumnLayoutProvider>
        </SidebarProvider>
      </QueryClientProvider>,
    );

    // Wait for localStorage hydration microtask
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId("active-flag").textContent).toBe("single");

    // Open Layouts picker above Read Later and select "Live Coverage"
    fireEvent.click(screen.getByRole("button", { name: "Saved Layouts" }));
    fireEvent.click(await screen.findByText("Live Coverage"));

    expect(screen.getByTestId("active-flag").textContent).toBe("multi");
    expect(screen.getByTestId("col-count").textContent).toBe("2");
    expect(screen.getByTestId("first-width").textContent).toBe(String(WIDE_COLUMN_WIDTH));
    expect(document.querySelector('[data-multicolumn-workspace="desktop"]')).not.toBeNull();

    // Option 1: Shrink viewport below 768px -> suspends to 1 focused pane + top column switcher pills
    mobileMode = true;
    rerender(
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <MultiColumnLayoutProvider>
            <TestHarness />
          </MultiColumnLayoutProvider>
        </SidebarProvider>
      </QueryClientProvider>,
    );

    expect(document.querySelector('[data-multicolumn-workspace="mobile-handoff"]')).not.toBeNull();
    expect(screen.getByRole("tablist", { name: "Open Layout Columns" })).toBeTruthy();
    // Saved desktop width must remain untouched!
    expect(screen.getByTestId("first-width").textContent).toBe(String(WIDE_COLUMN_WIDTH));

    // Switch focused column pill on mobile, then widen back to desktop
    fireEvent.click(screen.getByRole("tab", { name: "Home" }));
    mobileMode = false;
    rerender(
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <MultiColumnLayoutProvider>
            <TestHarness />
          </MultiColumnLayoutProvider>
        </SidebarProvider>
      </QueryClientProvider>,
    );

    expect(document.querySelector('[data-multicolumn-workspace="desktop"]')).not.toBeNull();
    expect(screen.getByTestId("col-count").textContent).toBe("2");
    expect(screen.getByTestId("first-width").textContent).toBe(String(WIDE_COLUMN_WIDTH));
  });
});
