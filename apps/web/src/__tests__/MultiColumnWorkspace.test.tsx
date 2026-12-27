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
import { PublicationSidebarProvider } from "@/contexts/PublicationSidebarContext";
import { ReadRouteProvider } from "@/contexts/ReadRouteContext";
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

function TestProviders({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <PublicationSidebarProvider>
        <ReadRouteProvider>
          <SidebarProvider>
            <MultiColumnLayoutProvider>{children}</MultiColumnLayoutProvider>
          </SidebarProvider>
        </ReadRouteProvider>
      </PublicationSidebarProvider>
    </QueryClientProvider>
  );
}

function TestHarness() {
  const layout = useMultiColumnLayout();
  return (
    <div>
      <SidebarLayoutsTab />
      <button
        type="button"
        data-testid="drag-home-source"
        onPointerDown={(event) => layout.startSectionDrag(event, "social:home", "Home")}
      >
        Drag Home
      </button>
      <div data-testid="active-flag">{layout.isMultiColumnActive ? "multi" : "single"}</div>
      <div data-testid="col-count">{layout.columns.length}</div>
      <div data-testid="col-sections">
        {layout.columns
          .map((col) => col.tabs.map((tab) => tab.section).join("+"))
          .join(",")}
      </div>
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
      <TestProviders>
        <TestHarness />
      </TestProviders>,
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
      <TestProviders>
        <TestHarness />
      </TestProviders>,
    );

    expect(document.querySelector('[data-multicolumn-workspace="mobile-handoff"]')).not.toBeNull();
    expect(screen.getByRole("tablist", { name: "Open Layout Columns" })).toBeTruthy();
    // Saved desktop width must remain untouched!
    expect(screen.getByTestId("first-width").textContent).toBe(String(WIDE_COLUMN_WIDTH));

    // Switch focused column pill on mobile, then widen back to desktop
    fireEvent.click(screen.getByRole("tab", { name: "Home" }));
    mobileMode = false;
    rerender(
      <TestProviders>
        <TestHarness />
      </TestProviders>,
    );

    expect(document.querySelector('[data-multicolumn-workspace="desktop"]')).not.toBeNull();
    expect(screen.getByTestId("col-count").textContent).toBe("2");
    expect(screen.getByTestId("first-width").textContent).toBe(String(WIDE_COLUMN_WIDTH));
  });

  it("shows full column drop overlays, inserts between columns, and shows a full skeleton at the end", async () => {
    const colA = createColumnWithPane(createPane("reader:subscribed"), 400);
    const colB = createColumnWithPane(createPane("social:notifications"), 400);
    saveSavedLayouts(window.localStorage, viewerDid, [
      {
        id: "lay_drop",
        name: "Two Columns",
        updatedAt: Date.now(),
        columns: [colA, colB],
      },
    ]);

    render(
      <TestProviders>
        <TestHarness />
      </TestProviders>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "Saved Layouts" }));
    fireEvent.click(await screen.findByText("Two Columns"));

    const mockRect = (left: number, width: number): DOMRect =>
      ({
        left,
        right: left + width,
        top: 60,
        bottom: 760,
        width,
        height: 700,
        x: left,
        y: 60,
        toJSON: () => ({}),
      }) as DOMRect;

    const scrollEl = document.querySelector<HTMLElement>('[data-multicolumn-scroll="true"]')!;
    scrollEl.getBoundingClientRect = () => mockRect(200, 1800);

    const mockColumnRects = () => {
      const colEls = Array.from(
        document.querySelectorAll<HTMLElement>("[data-multicolumn-column-id]"),
      );
      colEls.forEach((el, idx) => {
        el.getBoundingClientRect = () => mockRect(200 + idx * 408, 400);
      });
      const endEl = document.querySelector<HTMLElement>('[data-multicolumn-end-drop="true"]');
      if (endEl) {
        endEl.getBoundingClientRect = () => mockRect(200 + colEls.length * 408, 400);
      }
    };

    const dragSource = screen.getByTestId("drag-home-source");

    // 1. Drag over the middle of column 0 -> full column overlay lights up, drop stacks as tab
    mockColumnRects();
    fireEvent.pointerDown(dragSource, { button: 0, pointerType: "mouse", clientX: 50, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 400, clientY: 300 });
    mockColumnRects();
    fireEvent.pointerMove(window, { clientX: 400, clientY: 305 });

    const colOverlays = document.querySelectorAll('[data-multicolumn-drop-overlay="column"]');
    expect(colOverlays).toHaveLength(2);
    expect(colOverlays[0].getAttribute("data-drop-lit")).toBe("true");
    expect(document.querySelector('[data-multicolumn-end-drop="true"]')).not.toBeNull();
    fireEvent.pointerUp(window, { clientX: 400, clientY: 305 });

    expect(screen.getByTestId("col-count").textContent).toBe("2");
    expect(screen.getByTestId("col-sections").textContent).toBe(
      "reader:subscribed+social:home,social:notifications",
    );

    // 2. Drag between column 0 (200..600) and column 1 (608..1008) -> between zone lights up, drop inserts between
    mockColumnRects();
    fireEvent.pointerDown(dragSource, { button: 0, pointerType: "mouse", clientX: 50, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 604, clientY: 300 });
    mockColumnRects();
    fireEvent.pointerMove(window, { clientX: 604, clientY: 305 });

    const betweenZone = document.querySelector('[data-multicolumn-between-index="1"]');
    expect(betweenZone?.getAttribute("data-drop-lit")).toBe("true");
    fireEvent.pointerUp(window, { clientX: 604, clientY: 305 });

    expect(screen.getByTestId("col-count").textContent).toBe("3");
    expect(screen.getByTestId("col-sections").textContent).toBe(
      "reader:subscribed+social:home,social:home,social:notifications",
    );

    // 3. Drag past the last column -> full skeleton at end lights up, drop appends at end
    mockColumnRects();
    fireEvent.pointerDown(dragSource, { button: 0, pointerType: "mouse", clientX: 50, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 1550, clientY: 300 });
    mockColumnRects();
    fireEvent.pointerMove(window, { clientX: 1550, clientY: 305 });

    const endSkeleton = document.querySelector('[data-multicolumn-end-drop="true"]');
    expect(endSkeleton?.getAttribute("data-drop-lit")).toBe("true");
    fireEvent.pointerUp(window, { clientX: 1550, clientY: 305 });

    expect(screen.getByTestId("col-count").textContent).toBe("4");
    expect(screen.getByTestId("col-sections").textContent).toBe(
      "reader:subscribed+social:home,social:home,social:notifications,social:home",
    );
  });

  it("horizontally scrolls columns from wheel and Shift+wheel gestures anywhere inside column bodies", async () => {
    saveSavedLayouts(window.localStorage, viewerDid, [
      {
        id: "lay_scroll",
        name: "Wide Strip",
        updatedAt: Date.now(),
        columns: [
          createColumnWithPane(createPane("social:home"), 500),
          createColumnWithPane(createPane("social:notifications"), 500),
          createColumnWithPane(createPane("social:explore"), 500),
        ],
      },
    ]);

    render(
      <TestProviders>
        <TestHarness />
      </TestProviders>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "Saved Layouts" }));
    fireEvent.click(await screen.findByText("Wide Strip"));

    const scrollEl = document.querySelector<HTMLElement>('[data-multicolumn-scroll="true"]')!;
    Object.defineProperty(scrollEl, "scrollWidth", { configurable: true, value: 1600 });
    Object.defineProperty(scrollEl, "clientWidth", { configurable: true, value: 800 });
    scrollEl.scrollLeft = 0;

    const firstColumn = document.querySelector<HTMLElement>("[data-multicolumn-column-id]")!;
    const bodyTarget = firstColumn.children[1] as HTMLElement;

    // Horizontal trackpad/wheel gesture over the column body scrolls the column strip.
    fireEvent.wheel(bodyTarget, { deltaX: 180, deltaY: 10 });
    expect(scrollEl.scrollLeft).toBe(180);

    // Shift + vertical wheel over the column body also scrolls horizontally.
    fireEvent.wheel(bodyTarget, { deltaX: 0, deltaY: 120, shiftKey: true });
    expect(scrollEl.scrollLeft).toBe(300);

    // Normal vertical wheel does not move horizontal scroll.
    fireEvent.wheel(bodyTarget, { deltaX: 0, deltaY: 120 });
    expect(scrollEl.scrollLeft).toBe(300);

    // Nested horizontally scrollable container consumes the wheel while it has room, then chains when at edge.
    const nested = document.createElement("div");
    nested.style.overflowX = "auto";
    Object.defineProperty(nested, "scrollWidth", { configurable: true, value: 600 });
    Object.defineProperty(nested, "clientWidth", { configurable: true, value: 300 });
    nested.scrollLeft = 0;
    bodyTarget.appendChild(nested);

    fireEvent.wheel(nested, { deltaX: 100, deltaY: 0 });
    expect(scrollEl.scrollLeft).toBe(300);

    // Once nested scroller reaches its right edge, horizontal scroll chains to the column strip.
    nested.scrollLeft = 300;
    fireEvent.wheel(nested, { deltaX: 100, deltaY: 0 });
    expect(scrollEl.scrollLeft).toBe(400);
  });

  it("renders the Publications companion sidebar for both Subscribed and Following columns", async () => {
    saveSavedLayouts(window.localStorage, viewerDid, [
      {
        id: "lay_reader",
        name: "Reader Columns",
        updatedAt: Date.now(),
        columns: [
          createColumnWithPane(createPane("reader:subscribed"), WIDE_COLUMN_WIDTH),
          createColumnWithPane(createPane("reader:following"), WIDE_COLUMN_WIDTH),
        ],
      },
    ]);

    render(
      <TestProviders>
        <TestHarness />
      </TestProviders>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "Saved Layouts" }));
    fireEvent.click(await screen.findByText("Reader Columns"));

    const sidebars = screen.getAllByRole("complementary", {
      name: "Publications Sidebar",
    });
    expect(sidebars).toHaveLength(2);
    expect(screen.getByRole("button", { name: "All Subscribed" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "All Following" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Folders" })).toBeTruthy();
    expect(
      screen.getByRole("list", { name: "Subscribed Publications" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("list", { name: "Publications From Followed Accounts" }),
    ).toBeTruthy();
  });
});
