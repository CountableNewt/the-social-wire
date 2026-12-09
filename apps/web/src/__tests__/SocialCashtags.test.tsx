import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AppBskyFeedPost } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { MarketChart, MarketQuote } from "@/lib/marketDataClient";

const realAuth = { ...(await import("@/hooks/useAuth")) };
const realMarket = { ...(await import("@/lib/marketDataClient")) };
let client: QueryClient;
let requested: string[][];
let available: boolean;

const quote: MarketQuote = { ticker: "NVDA", name: "NVIDIA Corp", exchange: "NASDAQ", price: 182.41, previousClose: 178.13, change: 4.28, changePercent: 2.4, asOf: "2026-12-09T20:15:00Z", marketOpen: true, stale: false };
const chart: MarketChart = {
  ticker: "NVDA", range: "1M", stale: false, quote,
  bars: [{ date: "2026-11-10", open: 170, high: 171, low: 169, close: 170, volume: 1 }, { date: "2026-12-08", open: 180, high: 183, low: 179, close: 182, volume: 2 }],
};

beforeEach(() => {
  requested = [];
  available = true;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const oauth = { did: "did:plc:viewer" } as unknown as OAuthSession;
  mock.module("@/hooks/useAuth", () => ({
    ...realAuth,
    useAuth: () => ({ session: { did: oauth.did }, oauthSessionReloadSeq: 0, getOAuthSession: () => oauth }),
  }));
  mock.module("@/lib/marketDataClient", () => ({
    ...realMarket,
    fetchMarketQuotes: async (_: OAuthSession, tickers: string[]) => {
      requested.push(tickers);
      if (!available) throw new realMarket.MarketDataUnavailableError();
      return tickers.includes("NVDA") ? [quote] : [];
    },
    fetchMarketChart: async () => chart,
  }));
});

afterEach(() => {
  cleanup();
  client.clear();
  mock.module("@/hooks/useAuth", () => realAuth);
  mock.module("@/lib/marketDataClient", () => realMarket);
});

async function renderPost(text: string) {
  const { SocialRichText } = await import("@/components/Social/SocialRichText");
  const { SocialPostCashtagCard } = await import("@/components/Social/Markets/SocialPostCashtagCard");
  const record: AppBskyFeedPost.Record = { $type: "app.bsky.feed.post", text, createdAt: "2026-12-09T00:00:00Z" };
  return render(<QueryClientProvider client={client}>
    <SocialRichText record={record} cashtags />
    <div data-testid="card"><SocialPostCashtagCard text={text} /></div>
  </QueryClientProvider>);
}

describe("cashtag chips and chart card", () => {
  it("batches a post's cashtags and shows the change only for known symbols", async () => {
    await renderPost("Still think $NVDA runs, unlike $WIDGET");
    // The inline chip and the card header both show the day's change.
    await waitFor(() => expect(screen.getAllByText("+2.40%")).toHaveLength(2));
    expect(requested).toEqual([["NVDA", "WIDGET"]]);
    const widget = screen.getByText("$WIDGET");
    expect(widget.tagName).toBe("A");
    expect(widget.getAttribute("href")).toBe("https://bsky.app/search?q=%24WIDGET");
    const card = screen.getByTestId("card");
    await waitFor(() => expect(card.textContent).toContain("NVIDIA Corp · NASDAQ"));
    expect(card.textContent).toContain("$182.41");
    expect(card.querySelector('[aria-label="Expand $NVDA Chart"]')).toBeTruthy();
  });

  it("keeps plain links and no card when market data is unavailable", async () => {
    available = false;
    await renderPost("Watching $NVDA");
    await waitFor(() => expect(requested).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.getByText("$NVDA").tagName).toBe("A");
    expect(screen.getByTestId("card").textContent).toBe("");
  });

  it("does not detect cashtags unless the caller opts in", async () => {
    const { SocialRichText } = await import("@/components/Social/SocialRichText");
    render(<SocialRichText record={{ $type: "app.bsky.feed.post", text: "Plain $NVDA", createdAt: "2026-12-09T00:00:00Z" }} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(requested).toEqual([]);
  });
});
