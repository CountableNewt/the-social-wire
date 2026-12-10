"use client";

import { Bar, BarChart, XAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { MarketBar } from "@/lib/marketDataClient";
import { formatBarTooltipDate, formatVolume } from "./marketFormat";

const config = { volume: { label: "Volume", color: "var(--muted-foreground)" } } satisfies ChartConfig;

/** Volume bars aligned under the price chart's plot area. */
export function MarketVolumeChart({ bars, height = 44 }: { bars: MarketBar[]; height?: number }) {
  return <ChartContainer config={config} className="aspect-auto w-full" style={{ height }} initialDimension={{ width: 480, height }} aria-hidden>
    <BarChart data={bars} margin={{ top: 2, right: 56, bottom: 0, left: 0 }} barCategoryGap={1}>
      <XAxis dataKey="date" hide />
      <ChartTooltip
        cursor={false}
        isAnimationActive={false}
        content={<ChartTooltipContent
          hideIndicator
          labelFormatter={(_, payload) => formatBarTooltipDate(String(payload?.[0]?.payload?.date ?? ""))}
          formatter={value => <div className="flex w-full items-center justify-between gap-3">
            <span className="text-muted-foreground">Volume</span>
            <span className="font-medium tabular-nums text-foreground">{formatVolume(Number(value))}</span>
          </div>}
        />}
      />
      <Bar dataKey="volume" fill="var(--color-volume)" fillOpacity={0.35} radius={[2, 2, 0, 0]} isAnimationActive={false} />
    </BarChart>
  </ChartContainer>;
}
