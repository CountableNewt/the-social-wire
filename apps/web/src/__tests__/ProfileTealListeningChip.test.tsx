import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as ProfileLinks from "@/lib/profileLinks";
import * as TealClient from "@/lib/tealListeningStatus";
import { ProfileTealListeningChip } from "@/components/Account/ProfileTealListeningChip";

const actorDid = "did:plc:abcdefghijklmnopqrstuvwx";

describe("tealListeningStatus parser and loader", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    mock.restore();
  });

  it("parses fm.teal.actor.status with default 10-minute expiry when expiry is omitted", () => {
    const now = Date.parse("2026-12-10T20:05:00Z");
    const parsed = TealClient.parseTealListeningStatus({
      $type: "fm.teal.actor.status",
      time: "2026-12-10T20:00:00Z",
      item: {
        trackName: "Midnight City",
        artists: [{ artistName: "M83" }],
        releaseName: "Hurry Up, We're Dreaming",
        originUri: "https://music.example/track/1",
      },
    }, "fm.teal.actor.status", now);
    expect(parsed).toEqual({
      trackName: "Midnight City",
      artists: ["M83"],
      releaseName: "Hurry Up, We're Dreaming",
      url: "https://music.example/track/1",
      startedAt: Date.parse("2026-12-10T20:00:00Z"),
      expiresAt: Date.parse("2026-12-10T20:10:00Z"),
    });
  });

  it("parses fm.teal.alpha.actor.status with unix seconds and drops unsafe URLs", () => {
    const startedSec = Math.floor(Date.parse("2026-12-10T20:00:00Z") / 1000);
    const expirySec = startedSec + 600;
    const now = (startedSec + 120) * 1000;
    const parsed = TealClient.parseTealListeningStatus({
      $type: "fm.teal.alpha.actor.status",
      time: String(startedSec),
      expiry: String(expirySec),
      item: {
        trackName: "Crawling Towards the Light",
        artists: [{ artistName: "Strange Changes" }],
        originUrl: "javascript:alert(1)",
      },
    }, "fm.teal.alpha.actor.status", now);
    expect(parsed?.trackName).toBe("Crawling Towards the Light");
    expect(parsed?.artists).toEqual(["Strange Changes"]);
    expect(parsed?.url).toBeUndefined();
  });

  it("rejects future tracks and malformed explicit expiry instead of assuming active playback", () => {
    const now = Date.parse("2026-12-10T20:00:00Z");
    const item = { trackName: "Not Playing" };
    expect(TealClient.parseTealListeningStatus({ time: now + 1_000, item }, undefined, now)).toBeNull();
    expect(TealClient.parseTealListeningStatus({ time: now, expiry: "invalid", item }, undefined, now)).toBeNull();
  });

  it("returns null for expired status records", () => {
    const now = Date.parse("2026-12-10T20:20:00Z");
    expect(TealClient.parseTealListeningStatus({
      $type: "fm.teal.actor.status",
      time: "2026-12-10T20:00:00Z",
      expiry: "2026-12-10T20:10:00Z",
      item: { trackName: "Old Track", artists: [{ artistName: "Artist" }] },
    }, "fm.teal.actor.status", now)).toBeNull();
  });

  it("picks the newest active status across stable and alpha teal.fm collections", async () => {
    const now = Date.parse("2026-12-10T20:05:00Z");
    spyOn(ProfileLinks, "resolveProfilePDS").mockResolvedValue(new URL("https://pds.example"));
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const collection = url.searchParams.get("collection");
      if (collection === "fm.teal.actor.status") {
        return Response.json({
          uri: `at://${actorDid}/fm.teal.actor.status/self`,
          value: {
            $type: "fm.teal.actor.status",
            time: "2026-12-10T20:01:00Z",
            expiry: "2026-12-10T20:11:00Z",
            item: { trackName: "Earlier Track", artists: [{ artistName: "Artist A" }] },
          },
        });
      }
      return Response.json({
        uri: `at://${actorDid}/fm.teal.alpha.actor.status/self`,
        value: {
          $type: "fm.teal.alpha.actor.status",
          time: "2026-12-10T20:04:00Z",
          expiry: "2026-12-10T20:14:00Z",
          item: { trackName: "Latest Track", artists: [{ artistName: "Artist B" }], originUrl: "https://teal.fm/track/2" },
        },
      });
    }) as unknown as typeof fetch;

    const status = await TealClient.loadTealListeningStatus(actorDid, undefined, now);
    expect(status?.trackName).toBe("Latest Track");
    expect(status?.artists).toEqual(["Artist B"]);
    expect(status?.url).toBe("https://teal.fm/track/2");
  });
});

describe("ProfileTealListeningChip", () => {
  let cache: QueryClient;

  beforeEach(() => {
    cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  });

  afterEach(() => {
    cleanup();
    cache.clear();
    mock.restore();
  });

  it("renders a linked teal.fm chip when the user is actively listening", async () => {
    const now = Date.now();
    spyOn(TealClient, "loadTealListeningStatus").mockResolvedValue({
      trackName: "Teardrop",
      artists: ["Massive Attack"],
      releaseName: "Mezzanine",
      url: "https://music.example/teardrop",
      startedAt: now - 30_000,
      expiresAt: now + 300_000,
    });
    render(
      <QueryClientProvider client={cache}>
        <ProfileTealListeningChip did={actorDid} />
      </QueryClientProvider>,
    );
    const link = await screen.findByRole("link", { name: "Listening to Teardrop by Massive Attack on teal.fm" });
    expect(link.getAttribute("href")).toBe("https://music.example/teardrop");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.textContent).toContain("Teardrop");
    expect(link.textContent).toContain("Massive Attack");
    expect(link.textContent).toContain("teal.fm");
  });

  it("renders a non-link status chip when no external track URL is present", async () => {
    const now = Date.now();
    spyOn(TealClient, "loadTealListeningStatus").mockResolvedValue({
      trackName: "Nude",
      artists: ["Radiohead"],
      startedAt: now - 10_000,
      expiresAt: now + 300_000,
    });
    render(
      <QueryClientProvider client={cache}>
        <ProfileTealListeningChip did={actorDid} />
      </QueryClientProvider>,
    );
    const chip = await screen.findByRole("status", { name: "Listening to Nude by Radiohead on teal.fm" });
    expect(chip.textContent).toContain("Nude");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("hides both sizes at expiry, including on a fresh mount with cached data", async () => {
    const now = Date.now();
    const name = "Listening to Ephemeral on teal.fm";
    const key = ["actorTealListeningStatus", actorDid];
    cache.setQueryData(key, { trackName: "Ephemeral", artists: [], startedAt: now, expiresAt: now + 200 });
    const view = render(<QueryClientProvider client={cache}>
      <ProfileTealListeningChip did={actorDid} />
      <ProfileTealListeningChip did={actorDid} compact />
    </QueryClientProvider>);
    expect(screen.getAllByLabelText(name)).toHaveLength(2);
    await waitFor(() => expect(screen.queryAllByLabelText(name)).toHaveLength(0));
    view.unmount();
    render(<QueryClientProvider client={cache}>
      <ProfileTealListeningChip did={actorDid} active={false} />
    </QueryClientProvider>);
    expect(screen.queryByLabelText(name)).toBeNull();
  });

  it("renders floating music notes, Open Track link, and progress bar in the compact popover", async () => {
    const restores: (() => void)[] = [];
    for (const [name, value] of Object.entries({
      getComputedStyle: window.getComputedStyle.bind(window),
      PointerEvent: window.MouseEvent,
      requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0),
      cancelAnimationFrame: clearTimeout,
    })) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
      Object.defineProperty(globalThis, name, { configurable: true, value });
      restores.push(() => { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });
    }
    const now = Date.now();
    spyOn(TealClient, "loadTealListeningStatus").mockResolvedValue({
      trackName: "Teardrop",
      artists: ["Massive Attack"],
      releaseName: "Mezzanine",
      url: "https://music.example/teardrop",
      startedAt: now - 150_000,
      expiresAt: now + 150_000,
    });
    try {
      render(
        <QueryClientProvider client={cache}>
          <ProfileTealListeningChip did={actorDid} />
          <ProfileTealListeningChip did={actorDid} compact />
        </QueryClientProvider>,
      );
      const pill = await screen.findByRole("link", { name: "Listening to Teardrop by Massive Attack on teal.fm" });
      expect(pill.querySelectorAll(".teal-float-note-1, .teal-float-note-2")).toHaveLength(2);
      const badge = await screen.findByRole("button", { name: "Listening to Teardrop by Massive Attack on teal.fm" });
      expect(badge.querySelectorAll(".teal-float-note-1, .teal-float-note-2")).toHaveLength(2);
      fireEvent.focus(badge);
      const tooltip = await screen.findByRole("tooltip");
      expect(tooltip.textContent).toContain("Now Playing");
      expect(tooltip.textContent).toContain("teal.fm");
      expect(tooltip.textContent).toContain("Teardrop");
      expect(tooltip.textContent).toContain("Massive Attack");
      expect(tooltip.textContent).toContain("Mezzanine");
      const trackLink = screen.getByRole("link", { name: /Open Track/i });
      expect(trackLink.getAttribute("href")).toBe("https://music.example/teardrop");
      const progress = screen.getByTestId("teal-listening-progress");
      const widthPct = Number.parseFloat(progress.style.width);
      expect(widthPct).toBeGreaterThanOrEqual(45);
      expect(widthPct).toBeLessThanOrEqual(55);
    } finally {
      cleanup();
      restores.forEach(restore => restore());
    }
  });

  it("renders nothing when the user is not actively listening", async () => {
    spyOn(TealClient, "loadTealListeningStatus").mockResolvedValue(null);
    const { container } = render(
      <QueryClientProvider client={cache}>
        <ProfileTealListeningChip did={actorDid} />
      </QueryClientProvider>,
    );
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(container.textContent).toBe("");
  });
});
