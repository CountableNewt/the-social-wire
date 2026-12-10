import { displayTicker } from "@/lib/cashtags";
import type { MarketQuote } from "@/lib/marketDataClient";
import { cn } from "@/lib/utils";
import { MarketChangeBadge } from "./MarketChangeBadge";
import { formatPrice } from "./marketFormat";

/** Ticker monogram, name and exchange beside the latest price and period change. */
export function MarketSymbolHeader({ ticker, name, exchange, quote, changePercent, changePeriod, className }: {
  ticker: string;
  name?: string;
  exchange?: string;
  quote?: MarketQuote | null;
  changePercent?: number;
  changePeriod?: string;
  className?: string;
}) {
  const label = displayTicker(ticker);
  return <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
    <span aria-hidden className="flex size-9 flex-none items-center justify-center rounded-lg bg-[var(--purple-surface)] text-[11px] font-extrabold tracking-tight text-[var(--purple-foreground)]">
      {label.slice(0, 4)}
    </span>
    <div className="min-w-0 flex-1">
      <div className="text-sm font-bold">${label}</div>
      {name || exchange ? <div className="truncate text-xs text-muted-foreground">{[name, exchange].filter(Boolean).join(" · ")}</div> : null}
    </div>
    {quote ? <div className="flex flex-none flex-col items-end gap-0.5">
      <span className="text-base font-bold tabular-nums">{formatPrice(quote.price)}</span>
      {changePercent !== undefined ? <MarketChangeBadge percent={changePercent} period={changePeriod} /> : null}
    </div> : null}
  </div>;
}
