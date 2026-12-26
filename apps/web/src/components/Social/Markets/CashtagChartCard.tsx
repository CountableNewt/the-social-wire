"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useState } from "react";
import { ExternalLink, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMarketChart } from "@/hooks/useMarketChart";
import { useMarketQuotes } from "@/hooks/useMarketQuote";
import { displayTicker } from "@/lib/cashtags";
import type { MarketQuote, MarketRange } from "@/lib/marketDataClient";
import { cn } from "@/lib/utils";
import { CashtagChartDialog } from "./CashtagChartDialog";
import { MarketPriceChart } from "./MarketPriceChart";
import { MarketRangeToggle } from "./MarketRangeToggle";
import { MarketSymbolHeader } from "./MarketSymbolHeader";
import { chartBarsWithLiveQuote, periodChangePercent } from "./marketChartSeries";
import { formatQuoteTime } from "./marketFormat";
import { tradingViewUrl } from "./marketLinks";

const CHART_HEIGHT = 120;

/**
 * Compact chart for a post's cashtags. It renders only once the AppView has
 * recognized at least one symbol, so unlisted "$WORD" text never reserves space.
 */
export function CashtagChartCard({ tickers }: { tickers: readonly string[] }) {
  const results = useMarketQuotes(tickers);
  const quotes = results.map(result => result.data).filter((quote): quote is MarketQuote => !!quote);
  const [selected, setSelected] = useState<string>();
  const active = quotes.find(quote => quote.ticker === selected) ?? quotes[0];
  if (!active) return null;
  return <CashtagChart quote={active} quotes={quotes} onSelect={setSelected} />;
}

function CashtagChart({ quote, quotes, onSelect }: { quote: MarketQuote; quotes: MarketQuote[]; onSelect: (ticker: string) => void }) {
  const terms = useSocialTerminology();
  const [range, setRange] = useState<MarketRange>("1M");
  const [expanded, setExpanded] = useState(false);
  const chart = useMarketChart(quote.ticker, range);
  const rawBars = chart.data?.ticker === quote.ticker ? chart.data.bars : [];
  const displayedRange = chart.data?.ticker === quote.ticker ? chart.data.range : undefined;
  const bars = chartBarsWithLiveQuote(rawBars, quote);
  const changePercent = periodChangePercent(bars);
  return <div className="overflow-hidden rounded-xl border bg-card text-card-foreground">
    <div className="px-3.5 pt-3">
      <MarketSymbolHeader
        ticker={quote.ticker}
        name={quote.name}
        exchange={quote.exchange}
        quote={quote}
        changePercent={changePercent}
        changePeriod={displayedRange}
      />
    </div>
    <div className="pt-1.5">
      {bars.length > 1
        ? <MarketPriceChart bars={bars} range={displayedRange} height={CHART_HEIGHT} />
        : !chart.isPending
          ? <div className="mx-3.5 flex items-center justify-center rounded-md text-xs text-muted-foreground" style={{ height: CHART_HEIGHT }}>
              {range === "1D" ? "Intraday chart unavailable" : "Chart data unavailable"}
            </div>
          : <Skeleton className="mx-3.5 rounded-md" style={{ height: CHART_HEIGHT }} />}
    </div>
    <div className="flex flex-wrap items-center gap-2 px-3.5 py-2">
      <MarketRangeToggle value={range} onChange={setRange} />
      {quotes.length > 1 ? <div className="ml-auto flex flex-wrap gap-1" role="group" aria-label={`Cashtags in ${terms.post}`}>
        {quotes.map(item => <button
          key={item.ticker} type="button" aria-pressed={item.ticker === quote.ticker} onClick={() => onSelect(item.ticker)}
          className={cn("rounded-full px-2 py-0.5 text-xs font-semibold transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
            item.ticker === quote.ticker ? "bg-[var(--purple-surface)] text-[var(--purple-foreground)]" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
        >${displayTicker(item.ticker)}</button>)}
      </div> : null}
    </div>
    <div className="flex items-center gap-2 border-t px-3.5 py-1.5 text-[11.5px] text-muted-foreground">
      <span className="min-w-0 truncate">{formatQuoteTime(quote.asOf, quote.marketOpen)} · Tiingo{quote.stale ? " · Delayed" : ""}</span>
      <a href={tradingViewUrl(quote.ticker)} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex flex-none items-center gap-1 font-semibold hover:text-foreground">
        TradingView<ExternalLink aria-hidden className="size-3" />
      </a>
      <Button variant="ghost" size="icon-xs" aria-label={`Expand $${displayTicker(quote.ticker)} Chart`} onClick={() => setExpanded(true)}>
        <Maximize2 aria-hidden />
      </Button>
    </div>
    <CashtagChartDialog ticker={quote.ticker} open={expanded} onOpenChange={setExpanded} initialRange={range} />
  </div>;
}
