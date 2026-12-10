"use client";

import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { displayTicker } from "@/lib/cashtags";
import { searchMarketSymbols, type MarketSymbolMatch } from "@/lib/marketDataClient";
import type { PeopleSuggestionControl } from "./SocialPeopleSuggestions";

function formatQuotePrice(price: number): string {
  return `$${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatQuoteChange(changePercent: number): string {
  const sign = changePercent > 0 ? "+" : "";
  return `${sign}${changePercent.toFixed(2)}%`;
}

export const SocialCashtagSuggestions = forwardRef<PeopleSuggestionControl, {
  query: string;
  id: string;
  onSelect: (symbol: MarketSymbolMatch) => void;
  onDismiss: () => void;
  onActiveChange: (id: string | undefined) => void;
}>(function SocialCashtagSuggestions({ query, id, onSelect, onDismiss, onActiveChange }, ref) {
  const { session, getOAuthSession } = useAuth();
  const oauth = getOAuthSession();
  const [debounced, setDebounced] = useState<string>();
  const [active, setActive] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 150);
    return () => clearTimeout(timer);
  }, [query]);
  const ready = debounced !== undefined && debounced === query && !!session && !!oauth;
  const results = useQuery({
    queryKey: ["marketSymbolSearch", session?.did, debounced?.toUpperCase() ?? ""],
    enabled: ready,
    staleTime: 300_000,
    retry: false,
    queryFn: ({ signal }) => searchMarketSymbols(oauth!, debounced ?? "", 6, signal),
  });
  const symbols = ready ? (results.data ?? []) : [];
  const selected = Math.min(active, Math.max(0, symbols.length - 1));
  const activeId = symbols[selected] ? `${id}-${selected}` : undefined;
  useEffect(() => { onActiveChange(activeId); }, [activeId, onActiveChange]);
  useImperativeHandle(ref, () => ({
    keyDown(key) {
      if (key === "Escape") { onDismiss(); return true; }
      if (!symbols.length) return false;
      if (key === "ArrowDown" || key === "ArrowUp") {
        setActive((selected + (key === "ArrowDown" ? 1 : symbols.length - 1)) % symbols.length);
        return true;
      }
      if (key === "Enter" || key === "Tab") { onSelect(symbols[selected]); return true; }
      return false;
    },
  }));
  return <div className="mt-2 max-h-60 w-full overflow-y-auto rounded-xl border border-border/75 bg-muted/35 p-1.5 text-popover-foreground">
    <p className="px-2 pb-1 pt-0.5 text-[11px] font-medium text-muted-foreground">Tickers</p>
    <div id={id} role="listbox" aria-label="Cashtag Suggestions" className="flex flex-col gap-0.5">
      {symbols.map((symbol, index) => {
        const isSelected = index === selected;
        const tickerLabel = `$${displayTicker(symbol.ticker)}`;
        const subtitle = [symbol.exchange, symbol.assetType].filter(Boolean).join(" · ");
        return <button
          type="button"
          role="option"
          id={`${id}-${index}`}
          aria-label={`${tickerLabel} ${symbol.name}`}
          aria-selected={isSelected}
          key={symbol.ticker}
          onPointerDown={event => event.preventDefault()}
          onClick={() => onSelect(symbol)}
          className={`flex w-full min-w-0 items-center justify-between gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${isSelected ? "bg-card shadow-xs ring-1 ring-primary/25" : "hover:bg-card/80"}`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <span className={`min-w-13 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-semibold ${isSelected ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}>{tickerLabel}</span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{symbol.name}</span>
              {subtitle ? <span className="block truncate text-xs text-muted-foreground">{subtitle}</span> : null}
            </span>
          </span>
          <span className="shrink-0 text-right tabular-nums">
            {symbol.quote ? <>
              <span className="block text-xs font-semibold">{formatQuotePrice(symbol.quote.price)}</span>
              <span className={`block text-[11px] font-medium ${symbol.quote.change >= 0 ? "text-market-up" : "text-market-down"}`}>{formatQuoteChange(symbol.quote.changePercent)}</span>
            </> : <span className="text-xs text-muted-foreground">—</span>}
          </span>
        </button>;
      })}
    </div>
    {!symbols.length ? <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
      {!oauth ? "Sign In To Search Tickers" : results.isError ? "Tickers Could Not Be Loaded" : debounced !== query || results.isPending ? "Searching Tickers…" : "No Matching Tickers"}
    </p> : null}
  </div>;
});
