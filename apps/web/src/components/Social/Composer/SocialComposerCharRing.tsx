"use client";

import { cn } from "@/lib/utils";

const RADIUS = 8.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function SocialComposerCharRing({
  count,
  limit = 300,
  suffix,
  className,
}: {
  count: number;
  limit?: number;
  suffix?: string;
  className?: string;
}) {
  const ratio = Math.min(1, Math.max(0, count / limit));
  const offset = CIRCUMFERENCE * (1 - ratio);
  const over = count > limit;
  const near = !over && count >= limit - 25;
  return (
    <span
      aria-live="polite"
      className={cn(
        "inline-flex items-center gap-1.5 text-xs tabular-nums",
        over ? "font-medium text-destructive" : near ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground",
        className,
      )}
    >
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 22 22" className="shrink-0">
        <circle cx="11" cy="11" r={RADIUS} fill="none" stroke="currentColor" strokeWidth="2.2" className="opacity-20" />
        <circle
          cx="11"
          cy="11"
          r={RADIUS}
          fill="none"
          stroke={over ? "var(--destructive)" : near ? "currentColor" : "var(--primary)"}
          strokeWidth="2.2"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform="rotate(-90 11 11)"
        />
      </svg>
      <span>{count}/{limit}{suffix ? ` ${suffix}` : ""}</span>
    </span>
  );
}
