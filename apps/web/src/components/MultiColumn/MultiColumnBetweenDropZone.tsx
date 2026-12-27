"use client";

import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

interface MultiColumnBetweenDropZoneProps {
  index: number;
  active: boolean;
  /** Leading slot sits flush against the left edge of the first column so it never clips. */
  leading?: boolean;
}

/**
 * Insertion indicator rendered between columns (and at the leading edge before column 0)
 * without shifting column coordinates during drag.
 */
export function MultiColumnBetweenDropZone({
  index,
  active,
  leading = false,
}: MultiColumnBetweenDropZoneProps) {
  return (
    <div
      aria-hidden="true"
      data-multicolumn-between-index={index}
      data-drop-lit={active ? "true" : undefined}
      className={cn(
        "pointer-events-none relative shrink-0 self-stretch",
        leading ? "w-0" : "w-2",
        active ? "z-50" : "z-30",
      )}
    >
      <div
        className={cn(
          "absolute inset-y-1 transition-all",
          leading ? "left-0.5" : "left-1/2 -translate-x-1/2",
          active
            ? "w-5 rounded-xl border-2 border-dashed border-primary bg-primary/20 backdrop-blur-[1px]"
            : leading
              ? "w-0 border-l-2 border-dashed border-transparent"
              : "w-0 border-l-2 border-dashed border-border/50",
        )}
      />
      {active ? (
        <>
          <div
            className={cn(
              "absolute inset-y-2 w-1 rounded-full bg-primary shadow-sm",
              leading ? "left-2.5" : "left-1/2 -translate-x-1/2",
            )}
          />
          <div
            className={cn(
              "absolute top-1/2 -translate-y-1/2",
              leading ? "left-2" : "left-1/2 -translate-x-1/2",
            )}
          >
            <span className="inline-flex items-center gap-1 rounded-full border border-primary bg-primary px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-primary-foreground shadow-md">
              <Plus className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Insert Column</span>
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
