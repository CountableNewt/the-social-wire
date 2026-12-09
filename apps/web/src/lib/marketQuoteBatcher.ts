import { MAX_QUOTE_TICKERS, type MarketQuote } from "@/lib/marketDataClient";

type Waiter = { resolve: (quote: MarketQuote | null) => void; reject: (error: unknown) => void };

export interface MarketQuoteBatcher {
  /** Resolves with the ticker's quote, or null when the AppView omitted it. */
  load(ticker: string): Promise<MarketQuote | null>;
}

/**
 * Coalesces quote requests made within `delayMs` (one feed render) into
 * `getQuotes` calls of at most MAX_QUOTE_TICKERS, so a timeline full of
 * cashtags costs one or two Function invocations instead of one per chip.
 */
export function createMarketQuoteBatcher(
  fetchMany: (tickers: string[]) => Promise<MarketQuote[]>,
  delayMs = 16,
): MarketQuoteBatcher {
  let pending = new Map<string, Waiter[]>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    const batch = pending;
    pending = new Map();
    timer = undefined;
    const tickers = [...batch.keys()];
    for (let index = 0; index < tickers.length; index += MAX_QUOTE_TICKERS) {
      const chunk = tickers.slice(index, index + MAX_QUOTE_TICKERS);
      fetchMany(chunk).then(quotes => {
        const byTicker = new Map(quotes.map(quote => [quote.ticker, quote]));
        for (const ticker of chunk) for (const waiter of batch.get(ticker)!) waiter.resolve(byTicker.get(ticker) ?? null);
      }, error => {
        for (const ticker of chunk) for (const waiter of batch.get(ticker)!) waiter.reject(error);
      });
    }
  };

  return {
    load(ticker) {
      return new Promise((resolve, reject) => {
        const waiters = pending.get(ticker) ?? [];
        waiters.push({ resolve, reject });
        pending.set(ticker, waiters);
        timer ??= setTimeout(flush, delayMs);
      });
    },
  };
}
