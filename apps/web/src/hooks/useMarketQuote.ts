"use client";

import { useQueries, useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { useAuth } from "@/hooks/useAuth";
import { fetchMarketQuotes, MarketDataUnavailableError, type MarketQuote } from "@/lib/marketDataClient";
import { createMarketQuoteBatcher, type MarketQuoteBatcher } from "@/lib/marketQuoteBatcher";

const batchers = new WeakMap<OAuthSession, MarketQuoteBatcher>();

function batcherFor(session: OAuthSession): MarketQuoteBatcher {
  let batcher = batchers.get(session);
  if (!batcher) {
    batcher = createMarketQuoteBatcher(tickers => fetchMarketQuotes(session, tickers));
    batchers.set(session, batcher);
  }
  return batcher;
}

function useQuoteOptions() {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  return (ticker: string, enabled: boolean): UseQueryOptions<MarketQuote | null> => ({
    queryKey: ["marketQuote", session?.did, oauthSessionReloadSeq, ticker],
    queryFn: () => {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error("Sign in to load quotes.");
      return batcherFor(oauth).load(ticker);
    },
    enabled: enabled && !!session,
    // The AppView refreshes open-market quotes every 15 minutes at most.
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: (failures, error) => !(error instanceof MarketDataUnavailableError) && failures < 1,
    refetchOnWindowFocus: false,
  });
}

/** One cashtag's quote, batched with every other chip rendered in the same frame. */
export function useMarketQuote(ticker: string, enabled = true) {
  const options = useQuoteOptions();
  return useQuery(options(ticker, enabled));
}

/** Quotes for a post's cashtags; unknown symbols resolve to null. */
export function useMarketQuotes(tickers: readonly string[], enabled = true) {
  const options = useQuoteOptions();
  return useQueries({ queries: tickers.map(ticker => options(ticker, enabled)) });
}
