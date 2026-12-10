"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Skeleton } from "@/components/ui/skeleton";
import { useMarketChart } from "@/hooks/useMarketChart";
import { useMarketQuote } from "@/hooks/useMarketQuote";
import { CashtagChartDialog } from "./CashtagChartDialog";
import { MarketChangeBadge } from "./MarketChangeBadge";
import { MarketPriceChart } from "./MarketPriceChart";
import { MarketSymbolHeader } from "./MarketSymbolHeader";
import { chartBarsWithLiveQuote, periodChangePercent } from "./marketChartSeries";
import { formatQuoteTime } from "./marketFormat";
import { cashtagSearchUrl } from "./marketLinks";

const linkClassName = "text-primary underline-offset-4 hover:underline";

/**
 * Inline cashtag: the link text plus today's change once the AppView knows the
 * symbol. Hovering previews a one-month chart; unknown symbols stay plain links.
 */
export function CashtagHoverCard({ ticker, children }: { ticker: string; children: ReactNode }) {
  const quote = useMarketQuote(ticker).data;
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const href = cashtagSearchUrl(ticker);
  if (!quote) return <a href={href} target="_blank" rel="noopener noreferrer" className={linkClassName}>{children}</a>;
  return <>
    <HoverCard open={open} onOpenChange={setOpen}>
      <HoverCardTrigger
        href={href} target="_blank" rel="noopener noreferrer"
        className={`${linkClassName} inline-flex items-baseline gap-1 whitespace-nowrap`}
      >
        {children}<MarketChangeBadge percent={quote.changePercent} size="sm" className="self-center" />
      </HoverCardTrigger>
      <HoverCardContent className="w-72 p-3" side="bottom" align="start">
        {open ? <HoverPreview ticker={ticker} onExpand={() => { setOpen(false); setExpanded(true); }} /> : null}
      </HoverCardContent>
    </HoverCard>
    <CashtagChartDialog ticker={ticker} open={expanded} onOpenChange={setExpanded} initialRange="1M" />
  </>;
}

function HoverPreview({ ticker, onExpand }: { ticker: string; onExpand: () => void }) {
  const quote = useMarketQuote(ticker).data;
  const chart = useMarketChart(ticker, "1M");
  const rawBars = chart.data?.ticker === ticker ? chart.data.bars : [];
  const bars = chartBarsWithLiveQuote(rawBars, quote);
  const changePercent = periodChangePercent(bars);
  return <div className="flex flex-col gap-2">
    <MarketSymbolHeader
      ticker={ticker}
      name={quote?.name}
      exchange={quote?.exchange}
      quote={quote}
      changePercent={changePercent}
      changePeriod={changePercent !== undefined ? "1M" : undefined}
    />
    <div className="-mx-1">{bars.length > 1 ? <MarketPriceChart bars={bars} height={84} /> : <Skeleton className="mx-1 h-[84px]" />}</div>
    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span className="truncate">1M{quote ? ` · ${formatQuoteTime(quote.asOf, quote.marketOpen)}` : ""}</span>
      <Button size="xs" onClick={onExpand}>View Chart</Button>
    </div>
  </div>;
}
