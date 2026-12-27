"use client";

import { Layers } from "lucide-react";
import { cn } from "@/lib/utils";

interface MultiColumnColumnDropOverlayProps {
  active: boolean;
}

/**
 * Full-column drop overlay shown over an existing column while dragging.
 * Dropping stacks the dragged section or pane as a new tab in this column.
 */
export function MultiColumnColumnDropOverlay({
  active,
}: MultiColumnColumnDropOverlayProps) {
  return (
    <div
      aria-hidden="true"
      data-multicolumn-drop-overlay="column"
      data-drop-zone="middle"
      data-drop-lit={active ? "true" : undefined}
      className={cn(
        "pointer-events-none absolute inset-0 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed p-4 transition-colors",
        active
          ? "border-primary bg-primary/18 backdrop-blur-[2px]"
          : "border-border/50 bg-background/10",
      )}
    >
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors",
          active
            ? "border-primary bg-primary text-primary-foreground shadow-md"
            : "border-border/70 bg-card/85 text-muted-foreground backdrop-blur-sm",
        )}
      >
        <Layers className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Stack as Tab</span>
      </span>
    </div>
  );
}
