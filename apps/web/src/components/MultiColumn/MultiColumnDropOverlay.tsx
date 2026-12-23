"use client";

import type { DropZone } from "@/lib/multiColumn/types";
import { cn } from "@/lib/utils";

interface MultiColumnDropOverlayProps {
  activeZone: DropZone | null;
}

const ZONES: readonly { zone: DropZone; label: string; className: string }[] = [
  {
    zone: "left",
    label: "New Column Left",
    className: "left-2 top-2 bottom-2 w-[29%]",
  },
  {
    zone: "middle",
    label: "Stack as Tab",
    className: "left-[32%] right-[32%] top-2 bottom-2",
  },
  {
    zone: "right",
    label: "New Column Right",
    className: "right-2 top-2 bottom-2 w-[29%]",
  },
];

export function MultiColumnDropOverlay({
  activeZone,
}: MultiColumnDropOverlayProps) {
  return (
    <div
      aria-hidden="true"
      data-multicolumn-drop-overlay="true"
      className="pointer-events-none absolute inset-0 z-40"
    >
      {ZONES.map(({ zone, label, className }) => {
        const lit = activeZone === zone;
        return (
          <div
            key={zone}
            data-drop-zone={zone}
            data-drop-lit={lit ? "true" : undefined}
            className={cn(
              "absolute flex items-center justify-center rounded-xl border-2 border-dashed px-2 text-center text-xs font-semibold transition-colors",
              className,
              lit
                ? "border-primary bg-primary/18 text-foreground backdrop-blur-[2px]"
                : "border-border/50 bg-background/15 text-muted-foreground/80",
            )}
          >
            <span>{label}</span>
          </div>
        );
      })}
    </div>
  );
}
