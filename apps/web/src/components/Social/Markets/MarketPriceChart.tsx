"use client";

import { useId } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { MarketBar } from "@/lib/marketDataClient";
import { cn } from "@/lib/utils";
import { formatAxisPrice, formatLongDate, formatPrice, formatShortDate } from "./marketFormat";

const upConfig = { close: { label: "Close", color: "var(--market-up)" } } satisfies ChartConfig;
const downConfig = { close: { label: "Close", color: "var(--market-down)" } } satisfies ChartConfig;

/**
 * Close-price area chart colored by direction over the range, with a dotted
 * baseline at the first close. `axes` adds dates, prices and a grid.
 */
export function MarketPriceChart({ bars, height, axes = false, onActiveBarChange, className }: {
  bars: MarketBar[];
  height: number;
  axes?: boolean;
  onActiveBarChange?: (bar: MarketBar | null) => void;
  className?: string;
}) {
  const gradient = `market-fill-${useId().replace(/:/g, "")}`;
  if (bars.length < 2) return <div style={{ height }} className={className} />;
  const up = bars.at(-1)!.close >= bars[0]!.close;
  const closes = bars.map(bar => bar.close);
  const low = Math.min(...closes), high = Math.max(...closes), pad = (high - low) * 0.08 || high * 0.01;
  return <ChartContainer
    config={up ? upConfig : downConfig}
    className={cn("aspect-auto w-full", className)}
    style={{ height }}
    initialDimension={{ width: 480, height }}
    role="img"
    aria-label={`Price ${up ? "up" : "down"} from ${formatPrice(bars[0]!.close)} on ${formatLongDate(bars[0]!.date)} to ${formatPrice(bars.at(-1)!.close)} on ${formatLongDate(bars.at(-1)!.date)}`}
  >
    <AreaChart
      data={bars}
      margin={{ top: 6, right: 0, bottom: 0, left: 0 }}
      onMouseMove={state => {
        const index = Number(state?.activeTooltipIndex);
        onActiveBarChange?.(Number.isInteger(index) ? bars[index] ?? null : null);
      }}
      onMouseLeave={() => onActiveBarChange?.(null)}
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--color-close)" stopOpacity={0.28} />
          <stop offset="100%" stopColor="var(--color-close)" stopOpacity={0} />
        </linearGradient>
      </defs>
      {axes ? <CartesianGrid vertical={false} strokeDasharray="3 3" /> : null}
      <XAxis dataKey="date" hide={!axes} tickLine={false} axisLine={false} minTickGap={48} tickMargin={6} tickFormatter={formatShortDate} />
      <YAxis hide={!axes} orientation="right" width={56} tickLine={false} axisLine={false} domain={[low - pad, high + pad]} tickFormatter={formatAxisPrice} />
      <ReferenceLine y={bars[0]!.close} stroke="var(--muted-foreground)" strokeOpacity={0.5} strokeDasharray="2 4" />
      <ChartTooltip
        cursor={{ strokeWidth: 1 }}
        isAnimationActive={false}
        content={<ChartTooltipContent
          hideIndicator
          labelFormatter={(_, payload) => formatLongDate(String(payload?.[0]?.payload?.date ?? ""))}
          formatter={value => <div className="flex w-full items-center justify-between gap-3">
            <span className="text-muted-foreground">Close</span>
            <span className="font-medium tabular-nums text-foreground">{formatPrice(Number(value))}</span>
          </div>}
        />}
      />
      <Area
        dataKey="close" type="monotone" stroke="var(--color-close)" strokeWidth={2} fill={`url(#${gradient})`}
        isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
      />
    </AreaChart>
  </ChartContainer>;
}
