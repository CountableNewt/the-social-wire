"use client";

import { Columns3 } from "lucide-react";
import type { MultiColumnDragSession } from "@/lib/multiColumn/types";

export function MultiColumnDragChip({
  session,
}: {
  session: MultiColumnDragSession;
}) {
  return (
    <div
      aria-hidden="true"
      data-multicolumn-drag-chip="true"
      style={{
        left: session.clientX + 12,
        top: session.clientY + 12,
      }}
      className="pointer-events-none fixed z-50 inline-flex items-center gap-2 rounded-xl border border-primary/70 bg-popover px-3 py-1.5 text-xs font-semibold text-popover-foreground shadow-lg"
    >
      <Columns3 className="size-3.5 text-primary" aria-hidden="true" />
      <span>{session.payload.label}</span>
    </div>
  );
}
