import { ReaderRefreshWarning } from "@/lib/readerRefreshWarning";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import * as Navigation from "next/navigation";
import * as ReadRoute from "@/contexts/ReadRouteContext";
import * as ReadScope from "@/contexts/ReadSidebarScopeContext";
import * as Bootstrap from "@/contexts/PublicationSidebarContext";
import * as BulkRead from "@/hooks/useCachedBulkReadActions";
import * as Hydration from "@/hooks/useClientHydrated";
import * as Auth from "@/hooks/useAuth";
import * as ReadAge from "@/hooks/useFeedReadAgeActions";
import { ReadArticleFilterBar } from "@/app/read/ReadArticleFilterBar";
import { SidebarProvider } from "@/components/ui/sidebar";

const restores: (() => void)[] = [];
let feed = "subscribed";
let refreshPending = false;
let projectionError: Error | null = null;
let refreshMessage: string | undefined;
let refreshError: Error | null = null;

beforeEach(() => {
  refreshPending = false;
  projectionError = null; refreshMessage = undefined; refreshError = null;
  const media = Object.getOwnPropertyDescriptor(window, "matchMedia");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  restores.push(() => {
    if (media) Object.defineProperty(window, "matchMedia", media);
    else Reflect.deleteProperty(window, "matchMedia");
  });
  const spies = [
    spyOn(Auth, "useAuth").mockReturnValue({ session: null } as ReturnType<typeof Auth.useAuth>),
    spyOn(ReadAge, "useFeedReadAgeActions").mockReturnValue({ loadOptions: mock(async () => []), markBefore: mock(async () => undefined) }),
    spyOn(Navigation, "useRouter").mockReturnValue({ push: mock(() => {}) } as unknown as ReturnType<typeof Navigation.useRouter>),
    spyOn(Bootstrap, "useSidebarProjection").mockReturnValue({ allPublicationRows: [] } as unknown as ReturnType<typeof Bootstrap.useSidebarProjection>),
    spyOn(Navigation, "usePathname").mockReturnValue("/read"),
    spyOn(Navigation, "useSearchParams").mockImplementation(() => new URLSearchParams({ feed }) as unknown as ReturnType<typeof Navigation.useSearchParams>),
    spyOn(ReadRoute, "useReadRoute").mockReturnValue({ articleListFilter: "all" } as unknown as ReturnType<typeof ReadRoute.useReadRoute>),
    spyOn(ReadScope, "useReadSidebarScope").mockReturnValue({ activeFeedScope: { publications: [], displayName: "" } } as unknown as ReturnType<typeof ReadScope.useReadSidebarScope>),
    spyOn(Bootstrap, "useSidebarBootstrap").mockImplementation(() => ({ projectionError, refreshMessage, refresh: { mutate: mock(() => undefined), isPending: refreshPending, isError: !!refreshError, error: refreshError } }) as unknown as ReturnType<typeof Bootstrap.useSidebarBootstrap>),
    spyOn(BulkRead, "useCachedBulkReadActions").mockReturnValue({ bulkDisabled: true, applyMarkAllRead: mock(() => undefined) } as unknown as ReturnType<typeof BulkRead.useCachedBulkReadActions>),
    spyOn(Hydration, "useClientHydrated").mockReturnValue(true),
  ];
  restores.push(...spies.map(spy => () => spy.mockRestore()));
});

afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });

describe("read feed header", () => {
  it("shows a recoverable projection failure when no manual refresh status is available", () => {
    feed = "subscribed";
    projectionError = new Error("Publication projection unavailable");
    render(createElement(SidebarProvider, null, createElement(ReadArticleFilterBar)));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Couldn’t refresh. Try Refresh.");
    expect(alert.getAttribute("title")).toBe(projectionError.message);
    expect(screen.getByRole("button", { name: "Refresh Publications" })).toBeDefined();
  });

  it.each(["pending", "progress", "failure"])("prioritizes %s manual refresh feedback over an earlier projection failure", state => {
    feed = "subscribed";
    projectionError = new Error("Earlier projection failure");
    refreshPending = state !== "failure";
    refreshMessage = state === "progress" ? "Refreshing Articles…" : undefined;
    refreshError = state === "failure" ? new Error("Manual refresh failed") : null;
    render(createElement(SidebarProvider, null, createElement(ReadArticleFilterBar)));
    expect(screen.queryByRole("alert")).toBeNull();
    const expected = state === "pending" ? "Refreshing Publications…" : state === "progress" ? "Refreshing Articles…" : "Refresh Incomplete — Try Again";
    expect(screen.getAllByRole("status").some(status => status.textContent === expected)).toBe(true);
  });

  it("leaves a finished refresh to its toast instead of keeping a status row in the header", () => {
    feed = "subscribed";
    refreshMessage = "Refresh Complete";
    render(createElement(SidebarProvider, null, createElement(ReadArticleFilterBar)));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("Refresh Complete")).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh Publications" }).title).toBe("Refresh Complete");
  });

  it("shows a count warning on both layouts without claiming the article refresh failed", () => {
    feed = "subscribed";
    refreshError = new ReaderRefreshWarning("Articles Updated — Unread Counts Unavailable", "Try Refresh again.");
    render(createElement(SidebarProvider, null, createElement(ReadArticleFilterBar)));
    expect(screen.getAllByText(/Articles Updated — Unread Counts Unavailable/)).toHaveLength(2);
    expect(screen.queryByText(/Refresh Incomplete/)).toBeNull();
    expect(screen.getByRole("button", { name: "Retry Refresh Publications" }).title).toBe("Try Refresh again.");
  });

  it("shows visible progress before publication refresh progress arrives", () => {
    feed = "subscribed";
    refreshPending = true;
    render(createElement(SidebarProvider, null, createElement(ReadArticleFilterBar)));
    const refresh = screen.getByRole("button", { name: "Refreshing Publications" }) as HTMLButtonElement;
    expect(refresh.disabled).toBe(true);
    expect(refresh.getAttribute("aria-busy")).toBe("true");
    expect(refresh.querySelector(".animate-spin")).not.toBeNull();
    expect(screen.getAllByRole("status").some(status => status.textContent === "Refreshing Publications…")).toBe(true);
  });
  it.each(["wire", "circle", "finance", "sports"])("treats a retired %s feed parameter as the reader header", routeFeed => {
    feed = routeFeed;
    render(createElement(SidebarProvider, null, createElement(ReadArticleFilterBar)));
    expect(screen.getByRole("button", { name: "Refresh Publications" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: /The Wire|Your Circle|Finance|Sports/ })).toBeNull();
  });
});
