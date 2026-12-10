"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchMarketChart, MarketDataUnavailableError, type MarketRange } from "@/lib/marketDataClient";

/** Price bars for a cashtag; switching ranges keeps the previous chart on screen. */
export function useMarketChart(ticker: string, range: MarketRange, enabled = true) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const intraday = range === "1D" || range === "1W";
  return useQuery({
    queryKey: ["marketChart", session?.did, oauthSessionReloadSeq, ticker, range],
    queryFn: ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error("Sign in to load charts.");
      return fetchMarketChart(oauth, ticker, range, signal);
    },
    enabled: enabled && !!session,
    placeholderData: keepPreviousData,
    // Intraday ranges refresh every 15m during market hours; daily history refreshes once per trading day.
    staleTime: intraday ? 5 * 60_000 : 30 * 60_000,
    gcTime: 30 * 60_000,
    retry: (failures, error) => !(error instanceof MarketDataUnavailableError) && failures < 1,
    refetchOnWindowFocus: false,
  });
}
