"use client";

import { Columns3, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

interface MultiColumnEndSkeletonProps {
  width: number;
  active: boolean;
  label: string;
}

const SKELETON_ROWS = [
  { titleWidth: "w-3/4", lineWidth: "w-full", subWidth: "w-2/3" },
  { titleWidth: "w-2/3", lineWidth: "w-5/6", subWidth: "w-1/2" },
  { titleWidth: "w-4/5", lineWidth: "w-full", subWidth: "w-3/5" },
  { titleWidth: "w-3/5", lineWidth: "w-5/6", subWidth: "w-2/3" },
  { titleWidth: "w-3/4", lineWidth: "w-4/5", subWidth: "w-1/2" },
] as const;

/**
 * Full-height column skeleton shown at the end of the multi-column strip while dragging.
 * Dropping appends the dragged section or pane as a new column at the end.
 */
export function MultiColumnEndSkeleton({
  width,
  active,
  label,
}: MultiColumnEndSkeletonProps) {
  return (
    <div
      aria-hidden="true"
      data-multicolumn-end-drop="true"
      data-drop-lit={active ? "true" : undefined}
      style={{ width: `${width}px` }}
      className={cn(
        "pointer-events-none relative flex h-full shrink-0 flex-col overflow-hidden rounded-2xl border-2 border-dashed transition-all",
        active
          ? "border-primary bg-primary/10 shadow-sm backdrop-blur-[1px]"
          : "border-border/50 bg-card/30 opacity-65",
      )}
    >
      {/* Header skeleton matching MultiColumnHeader */}
      <div
        className={cn(
          "flex shrink-0 flex-col border-b transition-colors",
          active
            ? "border-primary/30 bg-primary/10"
            : "border-border/40 bg-muted/25",
        )}
      >
        <div className="flex h-9 items-center justify-between gap-2 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <Columns3
              className={cn(
                "size-3.5 shrink-0",
                active ? "text-primary" : "text-muted-foreground/70",
              )}
              aria-hidden="true"
            />
            <span
              className={cn(
                "truncate text-xs font-semibold",
                active ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {active ? label : "New Column"}
            </span>
          </div>
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
              active
                ? "bg-primary text-primary-foreground"
                : "bg-muted/70 text-muted-foreground",
            )}
          >
            <Plus className="size-3" aria-hidden="true" />
            <span>New Column</span>
          </span>
        </div>
        <div className="flex h-7 items-center px-3">
          <div
            className={cn(
              "h-4 w-32 rounded-full",
              active ? "animate-pulse bg-primary/20" : "bg-muted/50",
            )}
          />
        </div>
      </div>

      {/* Body card skeletons matching feed/social column cards */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-3">
        {SKELETON_ROWS.map((row, index) => (
          <div
            key={index}
            className={cn(
              "flex shrink-0 gap-3 rounded-xl border p-3 transition-colors",
              active
                ? "border-primary/25 bg-card/65"
                : "border-border/35 bg-card/35",
            )}
          >
            <div
              className={cn(
                "size-14 shrink-0 rounded-lg",
                active ? "animate-pulse bg-primary/18" : "bg-muted/45",
              )}
            />
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
              <div
                className={cn(
                  "h-3 rounded-full",
                  row.titleWidth,
                  active ? "animate-pulse bg-primary/25" : "bg-muted/55",
                )}
              />
              <div
                className={cn(
                  "h-2.5 rounded-full",
                  row.lineWidth,
                  active ? "animate-pulse bg-primary/15" : "bg-muted/40",
                )}
              />
              <div
                className={cn(
                  "h-2.5 rounded-full",
                  row.subWidth,
                  active ? "animate-pulse bg-primary/12" : "bg-muted/35",
                )}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
