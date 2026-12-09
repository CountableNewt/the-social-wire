"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MARKET_RANGES, type MarketRange } from "@/lib/marketDataClient";

export function MarketRangeToggle({ value, onChange, className }: { value: MarketRange; onChange: (range: MarketRange) => void; className?: string }) {
  return <ToggleGroup
    aria-label="Chart Range" size="sm" spacing={0} className={className}
    value={[value]} onValueChange={next => { if (next[0]) onChange(next[0] as MarketRange); }}
  >
    {MARKET_RANGES.map(range => <ToggleGroupItem key={range} value={range} aria-label={`Show ${range}`} className="px-2 text-xs tabular-nums">{range}</ToggleGroupItem>)}
  </ToggleGroup>;
}
