import type { MarketBar, MarketQuote } from "@/lib/marketDataClient";
import { isIntradayBarDate } from "./marketFormat";

const nyDateParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Calendar date in New York (US equity exchange time) as YYYY-MM-DD. */
export function nyTradingDate(iso: string): string | undefined {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return undefined;
  const parts = nyDateParts.formatToParts(parsed);
  const year = parts.find(part => part.type === "year")?.value;
  const month = parts.find(part => part.type === "month")?.value;
  const day = parts.find(part => part.type === "day")?.value;
  return year && month && day ? `${year}-${month}-${day}` : undefined;
}

/**
 * Returns the chart bars with the live quote appended when it is newer than
 * the latest bar:
 * - Daily series: when the quote's New York trading date is after the last EOD bar.
 * - Intraday series: when the quote timestamp is later on the same trading day.
 */
export function chartBarsWithLiveQuote(bars: readonly MarketBar[], quote?: MarketQuote | null): MarketBar[] {
  if (!bars.length) return [];
  if (!quote || !(quote.price > 0)) return [...bars];
  const last = bars.at(-1)!;
  const quoteDate = nyTradingDate(quote.asOf);
  if (!quoteDate) return [...bars];
  if (isIntradayBarDate(last.date)) {
    const lastDay = nyTradingDate(last.date);
    const lastMs = Date.parse(last.date);
    const quoteMs = Date.parse(quote.asOf);
    if (!lastDay || quoteDate !== lastDay || !Number.isFinite(lastMs) || !Number.isFinite(quoteMs) || quoteMs <= lastMs) {
      return [...bars];
    }
    return [
      ...bars,
      { date: quote.asOf, open: quote.price, high: quote.price, low: quote.price, close: quote.price, volume: 0 },
    ];
  }
  if (quoteDate <= last.date) return [...bars];
  return [
    ...bars,
    { date: quoteDate, open: quote.price, high: quote.price, low: quote.price, close: quote.price, volume: 0 },
  ];
}

/**
 * Percent movement from the first bar's close to the last bar's close in the
 * displayed series, or undefined when fewer than two bars are available.
 */
export function periodChangePercent(bars: readonly MarketBar[]): number | undefined {
  if (bars.length < 2) return undefined;
  const start = bars[0]!.close;
  const end = bars.at(-1)!.close;
  if (!(start > 0) || !Number.isFinite(end)) return undefined;
  return ((end - start) / start) * 100;
}

/**
 * Summarizes the latest trading session's Open/High/Low/Volume. For daily bars
 * this is the last bar; for intraday bars it aggregates all bars from the
 * latest New York trading day so 1D/1W show session OHLCV rather than one slice.
 */
export function latestSessionSummary(bars: readonly MarketBar[]): MarketBar | undefined {
  const last = bars.at(-1);
  if (!last) return undefined;
  if (!isIntradayBarDate(last.date)) return last;
  const latestDay = nyTradingDate(last.date);
  if (!latestDay) return last;
  const session = bars.filter(bar => isIntradayBarDate(bar.date) && nyTradingDate(bar.date) === latestDay);
  if (!session.length) return last;
  return session.slice(1).reduce<MarketBar>((acc, bar) => ({
    date: bar.date,
    open: acc.open,
    high: Math.max(acc.high, bar.high),
    low: Math.min(acc.low, bar.low),
    close: bar.close,
    volume: acc.volume + bar.volume,
  }), { ...session[0]! });
}
