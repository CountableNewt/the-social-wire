import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AppBskyFeedPost } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { MarketChart, MarketQuote, MarketRange } from "@/lib/marketDataClient";
import { chartBarsWithLiveQuote, latestSessionSummary, nyTradingDate, periodChangePercent } from "@/components/Social/Markets/marketChartSeries";

const realAuth = { ...(await import("@/hooks/useAuth")) };
const realMarket = { ...(await import("@/lib/marketDataClient")) };
let client: QueryClient;
let requested: string[][];
let available: boolean;
let chartsByRange: Partial<Record<MarketRange, MarketChart | null>>;
let activeQuote: MarketQuote;

const defaultQuote: MarketQuote = {
  ticker: "NVDA", name: "NVIDIA Corp", exchange: "NASDAQ",
  price: 182.41, previousClose: 178.13, change: 4.28, changePercent: 2.4,
  asOf: "2026-12-09T20:15:00Z", marketOpen: true, stale: false,
};
const defaultChart: MarketChart = {
  ticker: "NVDA", range: "1M", stale: false, quote: defaultQuote,
  bars: [
    { date: "2026-11-10", open: 170, high: 171, low: 169, close: 170, volume: 1 },
    { date: "2026-12-08", open: 180, high: 183, low: 179, close: 182, volume: 2 },
  ],
};

beforeEach(() => {
  requested = [];
  available = true;
  activeQuote = defaultQuote;
  chartsByRange = { "1M": defaultChart };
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
      return tickers.includes(activeQuote.ticker) ? [activeQuote] : [];
    },
    fetchMarketChart: async (_: OAuthSession, _ticker: string, range: MarketRange) => {
      return chartsByRange[range] ?? null;
    },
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
  it("batches a post's cashtags and shows day change inline and period change on the chart card", async () => {
    await renderPost("Still think $NVDA runs, unlike $WIDGET");
    // Inline chip shows today's quote change (+2.40%).
    await waitFor(() => expect(screen.getByText("+2.40%")).toBeTruthy());
    expect(requested).toEqual([["NVDA", "WIDGET"]]);
    const widget = screen.getByText("$WIDGET");
    expect(widget.tagName).toBe("A");
    expect(widget.getAttribute("href")).toBe("https://bsky.app/search?q=%24WIDGET");
    const card = screen.getByTestId("card");
    await waitFor(() => expect(card.textContent).toContain("NVIDIA Corp · NASDAQ"));
    expect(card.textContent).toContain("$182.41");
    // Card right chip shows 1M movement from 170 -> live quote 182.41 (+7.30%), with green graph.
    await waitFor(() => expect(card.textContent).toContain("+7.30%"));
    const badge = card.querySelector('[aria-label="1M change +7.30%"]');
    expect(badge?.className).toContain("text-market-up");
    const chartEl = card.querySelector('[data-slot="chart"]');
    expect(chartEl?.getAttribute("data-direction")).toBe("up");
    expect(card.querySelector('[aria-label="Expand $NVDA Chart"]')).toBeTruthy();
  });

  it("matches red/down on 1M and switches dynamically to green/up on 1Y even when daily change differs", async () => {
    activeQuote = {
      ticker: "NVDA", name: "NVIDIA Corp", exchange: "NASDAQ",
      price: 132.82, previousClose: 129.86, change: 2.96, changePercent: 2.28,
      asOf: "2026-12-09T21:00:00Z", marketOpen: false, stale: false,
    };
    chartsByRange = {
      "1M": {
        ticker: "NVDA", range: "1M", stale: false, quote: activeQuote,
        bars: [
          { date: "2026-11-09", open: 145, high: 146, low: 144, close: 145, volume: 10 },
          { date: "2026-12-09", open: 130, high: 133, low: 129, close: 132.82, volume: 20 },
        ],
      },
      "1Y": {
        ticker: "NVDA", range: "1Y", stale: false, quote: activeQuote,
        bars: [
          { date: "2025-12-09", open: 100, high: 101, low: 99, close: 100, volume: 10 },
          { date: "2026-12-09", open: 130, high: 133, low: 129, close: 132.82, volume: 20 },
        ],
      },
    };

    await renderPost("Rip $NVDA");
    // Inline chip stays green for today's +2.28% move.
    await waitFor(() => expect(screen.getByText("+2.28%")).toBeTruthy());

    const card = screen.getByTestId("card");
    // Card right chip and chart both show red down movement over 1M (−8.40%), NOT green +2.28%.
    await waitFor(() => expect(card.querySelector('[aria-label="1M change −8.40%"]')).toBeTruthy());
    expect(card.textContent).not.toContain("+2.28%");
    expect(card.querySelector('[aria-label="1M change −8.40%"]')?.className).toContain("text-market-down");
    expect(card.querySelector('[data-slot="chart"]')?.getAttribute("data-direction")).toBe("down");

    // Switching to 1Y updates both the right chip and chart direction to green/up (+32.82%).
    fireEvent.click(screen.getByLabelText("Show 1Y"));
    await waitFor(() => expect(card.querySelector('[aria-label="1Y change +32.82%"]')).toBeTruthy());
    expect(card.querySelector('[aria-label="1Y change +32.82%"]')?.className).toContain("text-market-up");
    expect(card.querySelector('[data-slot="chart"]')?.getAttribute("data-direction")).toBe("up");
  });

  it("supports 1D (15m) and 1W (1h) intraday charts and shows an empty state when 1D intraday is unavailable", async () => {
    activeQuote = {
      ticker: "NVDA", name: "NVIDIA Corp", exchange: "NASDAQ",
      price: 132.82, previousClose: 129.86, change: 2.96, changePercent: 2.28,
      asOf: "2026-12-09T20:15:00Z", marketOpen: true, stale: false,
    };
    chartsByRange = {
      "1M": defaultChart,
      "1D": {
        ticker: "NVDA", range: "1D", stale: false, quote: activeQuote,
        bars: [
          { date: "2026-12-09T14:30:00Z", open: 130, high: 131, low: 129.5, close: 130, volume: 100 },
          { date: "2026-12-09T14:45:00Z", open: 130, high: 132, low: 130, close: 131.3, volume: 150 },
        ],
      },
      "1W": {
        ticker: "NVDA", range: "1W", stale: false, quote: activeQuote,
        bars: [
          { date: "2026-12-03T14:30:00Z", open: 140, high: 141, low: 139, close: 140, volume: 500 },
          { date: "2026-12-09T19:00:00Z", open: 132, high: 133, low: 131, close: 132.82, volume: 600 },
        ],
      },
    };

    await renderPost("Checking $NVDA");
    const card = screen.getByTestId("card");
    await waitFor(() => expect(card.querySelector('[aria-label="Show 1D"]')).toBeTruthy());

    fireEvent.click(screen.getByLabelText("Show 1D"));
    // Live quote at 20:15Z appends onto 14:45Z same-day 15m series: 130 -> 132.82 (+2.17%).
    await waitFor(() => expect(card.querySelector('[aria-label="1D change +2.17%"]')).toBeTruthy());
    expect(card.querySelector('[data-slot="chart"]')?.getAttribute("data-direction")).toBe("up");

    fireEvent.click(screen.getByLabelText("Show 1W"));
    // Hourly 1W series: 140 -> 132.82 (−5.13%, down/red).
    await waitFor(() => expect(card.querySelector('[aria-label="1W change −5.13%"]')).toBeTruthy());
    expect(card.querySelector('[data-slot="chart"]')?.getAttribute("data-direction")).toBe("down");

    // Empty 1D intraday response renders friendly empty message and omits right chip.
    chartsByRange["1D"] = { ticker: "NVDA", range: "1D", stale: false, quote: activeQuote, bars: [] };
    client.removeQueries({ queryKey: ["marketChart"] });
    fireEvent.click(screen.getByLabelText("Show 1D"));
    await waitFor(() => expect(card.textContent).toContain("Intraday chart unavailable"));
    expect(card.querySelector('[aria-label^="1D change"]')).toBeNull();
  });

  it("omits the card right chip when chart history cannot resolve period movement", async () => {
    chartsByRange = { "1M": null };
    await renderPost("Watching $NVDA");
    await waitFor(() => expect(screen.getByText("+2.40%")).toBeTruthy());
    const card = screen.getByTestId("card");
    await waitFor(() => expect(card.textContent).toContain("$182.41"));
    // Card must not fall back to the daily quote change chip.
    expect(card.textContent).not.toContain("+2.40%");
    expect(card.textContent).not.toContain("%");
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

describe("marketChartSeries helpers", () => {
  it("converts UTC timestamps to America/New_York trading dates", () => {
    expect(nyTradingDate("2026-12-09T20:15:00Z")).toBe("2026-12-09");
    expect(nyTradingDate("2026-12-10T01:00:00Z")).toBe("2026-12-09");
    expect(nyTradingDate("not-a-date")).toBeUndefined();
  });

  it("appends live quote only when newer than the last daily bar", () => {
    const bars = [
      { date: "2026-11-10", open: 100, high: 100, low: 100, close: 100, volume: 1 },
      { date: "2026-12-08", open: 95, high: 95, low: 95, close: 95, volume: 1 },
    ];
    const newer = chartBarsWithLiveQuote(bars, { ...defaultQuote, price: 105, asOf: "2026-12-09T18:00:00Z" });
    expect(newer).toHaveLength(3);
    expect(newer.at(-1)?.date).toBe("2026-12-09");
    expect(periodChangePercent(newer)).toBeCloseTo(5, 5);

    const sameDay = chartBarsWithLiveQuote(bars, { ...defaultQuote, price: 105, asOf: "2026-12-08T21:00:00Z" });
    expect(sameDay).toHaveLength(2);
    expect(periodChangePercent(sameDay)).toBeCloseTo(-5, 5);
  });

  it("returns undefined period change when fewer than two bars exist", () => {
    expect(periodChangePercent([])).toBeUndefined();
    expect(periodChangePercent([{ date: "2026-12-09", open: 100, high: 100, low: 100, close: 100, volume: 1 }])).toBeUndefined();
  });

  it("handles intraday live quote appending and session OHLCV aggregation", () => {
    const intraday = [
      { date: "2026-12-08T19:00:00Z", open: 95, high: 96, low: 94, close: 95, volume: 100 },
      { date: "2026-12-09T14:30:00Z", open: 100, high: 104, low: 99, close: 103, volume: 200 },
      { date: "2026-12-09T14:45:00Z", open: 103, high: 108, low: 102, close: 107, volume: 350 },
    ];
    // Later same-day quote appends.
    const extended = chartBarsWithLiveQuote(intraday, { ...defaultQuote, price: 110, asOf: "2026-12-09T15:05:00Z" });
    expect(extended).toHaveLength(4);
    expect(extended.at(-1)?.close).toBe(110);
    // Next-day quote does NOT stretch yesterday's intraday series across a gap.
    const nextDay = chartBarsWithLiveQuote(intraday, { ...defaultQuote, price: 112, asOf: "2026-12-10T14:35:00Z" });
    expect(nextDay).toHaveLength(3);

    // Session summary aggregates only the latest trading day's bars.
    expect(latestSessionSummary(intraday)).toEqual({
      date: "2026-12-09T14:45:00Z",
      open: 100,
      high: 108,
      low: 99,
      close: 107,
      volume: 550,
    });
  });

  it("parses 1D intraday charts and RFC 3339 bar timestamps", () => {
    const parsed = realMarket.parseMarketChart({
      ticker: "NVDA",
      range: "1D",
      stale: false,
      bars: [
        { date: "2026-12-09T14:30:00Z", open: "130.00", high: "131.00", low: "129.50", close: "130.50", volume: 1200 },
      ],
    });
    expect(parsed?.range).toBe("1D");
    expect(parsed?.bars).toHaveLength(1);
    expect(parsed?.bars[0]?.date).toBe("2026-12-09T14:30:00Z");
  });
});
