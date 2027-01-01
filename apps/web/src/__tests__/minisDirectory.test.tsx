import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as Gateway from "@/lib/socialWireGatewayClient";
import * as Mobile from "@/hooks/use-mobile";
import { SidebarProvider } from "@/components/ui/sidebar";
import MinisPage from "@/app/media/minis/page";

const restores: Array<() => void> = [];

afterEach(() => {
  cleanup();
  restores.splice(0).forEach((restore) => restore());
});

describe("Minis directory page", () => {
  it("lists public Web Tiles from app.thesocialwire.tile.listTiles and supports category/search filtering", async () => {
    const fakeSession = { did: "did:plc:viewer" } as unknown as OAuthSession;
    const authSpy = spyOn(Auth, "useAuth").mockReturnValue({
      session: { did: "did:plc:viewer" },
      oauthSessionReloadSeq: 0,
      getOAuthSession: () => fakeSession,
      isLoading: false,
    } as ReturnType<typeof Auth.useAuth>);
    restores.push(() => authSpy.mockRestore());

    const requestedPaths: string[] = [];
    const gwSpy = spyOn(Gateway, "gatewayFetch").mockImplementation(async (_session, path) => {
      requestedPaths.push(path);
      return new Response(
        JSON.stringify({
          cursor: "page-2",
          tiles: [
            {
              uri: "at://did:plc:fivmz34azxgjafrk6ogns7k5/ing.dasl.masl/3n3mp4jg26k2v",
              did: "did:plc:fivmz34azxgjafrk6ogns7k5",
              handle: "mu.social",
              rkey: "3n3mp4jg26k2v",
              name: "mu advent",
              description: "An advent calendar with 24 surprises.",
              categories: ["games"],
              iconUrl: "https://appmosphe.re/img/did:plc:fivmz34azxgjafrk6ogns7k5/icon",
              screenshotUrl: "https://appmosphe.re/img/did:plc:fivmz34azxgjafrk6ogns7k5/shot",
              fallbackUrl: "https://appmosphe.re/@mu.social/3n3mp4jg26k2v",
              authorHandle: "mu.social",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    restores.push(() => gwSpy.mockRestore());

    const mobileSpy = spyOn(Mobile, "useIsMobile").mockReturnValue(false);
    restores.push(() => mobileSpy.mockRestore());

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <MinisPage />
        </SidebarProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(view.getByText("mu advent")).toBeTruthy());
    expect(view.getByText("@mu.social")).toBeTruthy();
    expect(view.getByText("Run Tile")).toBeTruthy();
    expect(view.getByText("Load More")).toBeTruthy();

    for (const [key, value] of Object.entries({
      requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0),
      cancelAnimationFrame: clearTimeout,
      getComputedStyle: window.getComputedStyle.bind(window),
      MutationObserver: window.MutationObserver,
      HTMLElement: window.HTMLElement,
      Element: window.Element,
      Node: window.Node,
    })) {
      const original = Object.getOwnPropertyDescriptor(globalThis, key);
      Object.defineProperty(globalThis, key, { configurable: true, value });
      restores.push(() => {
        if (original) Object.defineProperty(globalThis, key, original);
        else Reflect.deleteProperty(globalThis, key);
      });
    }
    const card = view.getByTestId("mini-directory-card");
    fireEvent.click(view.getByText("Run Tile"));
    const dialog = await view.findByRole("dialog", { name: "mu advent" });
    expect(card.contains(dialog)).toBe(false);
    expect(card.isConnected).toBe(true);
    fireEvent.click(view.getByText("Close Tile"));
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());

    fireEvent.click(view.getByRole("button", { name: "Games" }));
    await waitFor(() =>
      expect(requestedPaths.some((p) => p.includes("category=games"))).toBe(true),
    );

    fireEvent.change(view.getByLabelText("Search Minis"), { target: { value: "advent" } });
    fireEvent.click(view.getByRole("button", { name: "Search" }));
    await waitFor(() =>
      expect(requestedPaths.some((p) => p.includes("q=advent"))).toBe(true),
    );

    queryClient.clear();
  });
});
