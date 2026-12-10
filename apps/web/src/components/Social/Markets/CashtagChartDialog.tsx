"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useMarketChart } from "@/hooks/useMarketChart";
import { useMarketQuote } from "@/hooks/useMarketQuote";
import { displayTicker } from "@/lib/cashtags";
import type { MarketBar, MarketRange } from "@/lib/marketDataClient";
import { MarketPriceChart } from "./MarketPriceChart";
import { MarketRangeToggle } from "./MarketRangeToggle";
import { MarketVolumeChart } from "./MarketVolumeChart";
import { chartBarsWithLiveQuote, latestSessionSummary } from "./marketChartSeries";
import { formatBarStartDate, formatBarTooltipDate, formatPercent, formatPrice, formatQuoteTime, formatSignedPrice, formatVolume, isIntradayBarDate } from "./marketFormat";
import { tradingViewUrl } from "./marketLinks";

/** Expanded cashtag chart opened from the hover card or embed card. */
export function CashtagChartDialog({ ticker, open, onOpenChange, initialRange = "3M" }: {
  ticker: string; open: boolean; onOpenChange: (open: boolean) => void; initialRange?: MarketRange;
}) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-xl">
      {open ? <ExpandedChart ticker={ticker} initialRange={initialRange} /> : null}
    </DialogContent>
  </Dialog>;
}

function ExpandedChart({ ticker, initialRange }: { ticker: string; initialRange: MarketRange }) {
  const [range, setRange] = useState(initialRange);
  const [hovered, setHovered] = useState<MarketBar | null>(null);
  const chart = useMarketChart(ticker, range);
  const quote = useMarketQuote(ticker).data ?? chart.data?.quote;
  const rawBars = chart.data?.ticker === ticker ? chart.data.bars : [];
  const displayedRange = chart.data?.ticker === ticker ? chart.data.range : range;
  const bars = chartBarsWithLiveQuote(rawBars, quote);
  const first = bars[0], seriesEnd = bars.at(-1), session = latestSessionSummary(rawBars);
  const intraday = first ? isIntradayBarDate(first.date) : false;
  // Hovering reads a past bar; otherwise show the displayed series end (live quote when newer than last bar).
  const shownPrice = hovered?.close ?? seriesEnd?.close ?? quote?.price;
  const base = first?.close;
  const change = shownPrice !== undefined && base ? shownPrice - base : undefined;
  const yearHigh = chart.data?.yearHigh, yearLow = chart.data?.yearLow;
  const position = yearHigh && yearLow && quote && yearHigh > yearLow ? Math.min(1, Math.max(0, (quote.price - yearLow) / (yearHigh - yearLow))) : undefined;
  const label = displayTicker(ticker);

  return <div className="flex flex-col">
    <div className="flex flex-col gap-3 p-4 pb-2">
      <div className="min-w-0 pr-8">
        <DialogTitle className="text-base">${label}</DialogTitle>
        <DialogDescription className="truncate">{[chart.data?.name ?? quote?.name, chart.data?.exchange ?? quote?.exchange].filter(Boolean).join(" · ") || "Price Chart"}</DialogDescription>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div aria-live="polite">
          <div className="text-3xl leading-tight font-bold tabular-nums">{shownPrice !== undefined ? formatPrice(shownPrice) : <Skeleton className="h-9 w-32" />}</div>
          {change !== undefined && base ? <div className={`text-sm font-semibold tabular-nums ${change >= 0 ? "text-market-up" : "text-market-down"}`}>
            {formatSignedPrice(change)} ({formatPercent(change / base * 100)})
            <span className="ml-1 font-normal text-muted-foreground">{hovered ? `since ${formatBarStartDate(first!.date, displayedRange)} · ${formatBarTooltipDate(hovered.date)}` : `past ${displayedRange}`}</span>
          </div> : null}
        </div>
        <MarketRangeToggle value={range} onChange={setRange} />
      </div>
    </div>
    <div className="px-2">
      {bars.length > 1
        ? <MarketPriceChart bars={bars} range={displayedRange} height={220} axes onActiveBarChange={setHovered} />
        : !chart.isPending
          ? <div className="mx-2 flex h-[220px] items-center justify-center text-xs text-muted-foreground">
              {range === "1D" ? "Intraday chart unavailable" : "Chart data unavailable"}
            </div>
          : <Skeleton className="mx-2 h-[220px]" />}
    </div>
    {bars.length > 1 ? <div className="px-2 pb-2"><MarketVolumeChart bars={bars} /></div> : null}
    {session ? <dl className="grid grid-cols-2 gap-px border-t bg-border sm:grid-cols-4">
      {[["Open", formatPrice(session.open)], ["High", formatPrice(session.high)], ["Low", formatPrice(session.low)], ["Volume", formatVolume(session.volume)]].map(([term, value]) =>
        <div key={term} className="bg-popover px-4 py-2">
          <dt className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{term}</dt>
          <dd className="text-sm font-semibold tabular-nums">{value}</dd>
        </div>)}
    </dl> : null}
    {position !== undefined ? <div className="border-t px-4 py-3">
      <div className="flex justify-between text-xs"><span className="font-semibold">52-Week Range</span><span className="text-muted-foreground">{Math.round(position * 100)}% of Range</span></div>
      <div className="relative my-2 h-1.5 rounded-full bg-muted" role="meter" aria-label="Price within 52-week range" aria-valuemin={yearLow} aria-valuemax={yearHigh} aria-valuenow={quote!.price}>
        <div className="absolute inset-y-0 left-0 rounded-full bg-primary/70" style={{ width: `${position * 100}%` }} />
        <div className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-popover bg-primary" style={{ left: `${position * 100}%` }} />
      </div>
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums"><span>{formatPrice(yearLow!)}</span><span>{formatPrice(yearHigh!)}</span></div>
    </div> : null}
    <div className="flex items-center gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground">
      <span className="truncate">{quote ? `${formatQuoteTime(quote.asOf, quote.marketOpen)} · ` : ""}{intraday ? "Intraday prices" : "Daily prices"} from Tiingo{chart.data?.stale || quote?.stale ? " · Delayed" : ""}</span>
      <a href={tradingViewUrl(ticker)} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex flex-none items-center gap-1 font-semibold hover:text-foreground">
        Open in TradingView<ExternalLink aria-hidden className="size-3" />
      </a>
    </div>
  </div>;
}
