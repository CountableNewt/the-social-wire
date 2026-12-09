import { describe, expect, it } from "bun:test";
import { parseMarketChart, parseMarketQuote, type MarketQuote } from "@/lib/marketDataClient";
import { createMarketQuoteBatcher } from "@/lib/marketQuoteBatcher";

const wireQuote = { ticker: "AAPL", name: "Apple Inc", exchange: "NASDAQ", price: "241.06", previousClose: "238.1", change: "2.96", changePercent: "1.24", asOf: "2026-12-09T20:15:00Z", marketOpen: true, stale: false };

function quote(ticker: string): MarketQuote {
  return { ticker, price: 1, previousClose: 1, change: 0, changePercent: 0, asOf: "2026-12-09T20:15:00Z", marketOpen: true, stale: false };
}

describe("market data parsing", () => {
  it("parses decimal-string quotes from the lexicon wire shape", () => {
    expect(parseMarketQuote(wireQuote)).toEqual({ ...wireQuote, price: 241.06, previousClose: 238.1, change: 2.96, changePercent: 1.24 });
  });

  it("rejects quotes with numeric or malformed decimals", () => {
    expect(parseMarketQuote({ ...wireQuote, price: 241.06 })).toBeNull();
    expect(parseMarketQuote({ ...wireQuote, change: "1e3" })).toBeNull();
    expect(parseMarketQuote({ ...wireQuote, asOf: "yesterday" })).toBeNull();
  });

  it("parses charts and drops malformed bars", () => {
    const chart = parseMarketChart({
      ticker: "AAPL", range: "1M", stale: false, yearHigh: "260", yearLow: "180", quote: wireQuote,
      bars: [{ date: "2026-12-08", open: "1", high: "2", low: "0.5", close: "1.5", volume: 10 }, { date: "bad", open: "1", high: "1", low: "1", close: "1", volume: 1 }],
    });
    expect(chart?.bars).toEqual([{ date: "2026-12-08", open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }]);
    expect(chart?.yearHigh).toBe(260);
    expect(chart?.quote?.price).toBe(241.06);
    expect(parseMarketChart({ ticker: "AAPL", range: "2D", bars: [] })).toBeNull();
  });
});

describe("quote batching", () => {
  it("coalesces one frame of chips into batches of ten", async () => {
    const calls: string[][] = [];
    const batcher = createMarketQuoteBatcher(async tickers => {
      calls.push(tickers);
      return tickers.filter(ticker => ticker !== "WIDGET").map(quote);
    }, 1);
    const tickers = Array.from({ length: 12 }, (_, index) => `T${index}`);
    const results = await Promise.all([...tickers, "T0", "WIDGET"].map(ticker => batcher.load(ticker)));
    expect(calls.map(call => call.length)).toEqual([10, 3]);
    expect(results.slice(0, 12).map(result => result?.ticker)).toEqual(tickers);
    expect(results[12]?.ticker).toBe("T0");
    expect(results[13]).toBeNull();
  });

  it("rejects every waiter in a failed batch", async () => {
    const batcher = createMarketQuoteBatcher(async () => { throw new Error("offline"); }, 1);
    const results = await Promise.allSettled([batcher.load("AAPL"), batcher.load("MSFT")]);
    expect(results.map(result => result.status)).toEqual(["rejected", "rejected"]);
  });
});
