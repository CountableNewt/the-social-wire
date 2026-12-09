"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchMarketChart, MarketDataUnavailableError, type MarketRange } from "@/lib/marketDataClient";

/** Daily bars for a cashtag; switching ranges keeps the previous chart on screen. */
export function useMarketChart(ticker: string, range: MarketRange, enabled = true) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  return useQuery({
    queryKey: ["marketChart", session?.did, oauthSessionReloadSeq, ticker, range],
    queryFn: ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error("Sign in to load charts.");
      return fetchMarketChart(oauth, ticker, range, signal);
    },
    enabled: enabled && !!session,
    placeholderData: keepPreviousData,
    // History changes once per trading day; the AppView caches until then.
    staleTime: 30 * 60_000,
    gcTime: 30 * 60_000,
    retry: (failures, error) => !(error instanceof MarketDataUnavailableError) && failures < 1,
    refetchOnWindowFocus: false,
  });
}
