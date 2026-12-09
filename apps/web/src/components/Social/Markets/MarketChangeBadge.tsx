import { TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPercent } from "./marketFormat";

/** Percent change pill; direction is carried by the icon and sign, not color alone. */
export function MarketChangeBadge({ percent, className, size = "default" }: { percent: number; className?: string; size?: "default" | "sm" }) {
  const up = percent >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return <span className={cn(
    "inline-flex items-center gap-1 rounded-full font-semibold tabular-nums",
    size === "sm" ? "px-1.5 text-[11px] leading-[18px]" : "px-2 py-0.5 text-xs",
    up ? "bg-market-up/12 text-market-up" : "bg-market-down/12 text-market-down",
    className,
  )}>
    <Icon aria-hidden className={size === "sm" ? "size-3" : "size-3.5"} />
    {formatPercent(percent)}
  </span>;
}
