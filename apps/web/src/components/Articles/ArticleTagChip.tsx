"use client";

import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export function ArticleTagChip({
  tag,
  onRemove,
  disabled = false,
  className,
}: {
  tag: string;
  onRemove?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <span
      data-slot="article-tag-chip"
      className={cn(
        "inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-[var(--purple-border)] bg-[var(--purple-surface)] px-2.5 py-0.5 text-xs font-semibold text-[var(--purple-foreground)]",
        onRemove && "pr-1.5",
        className,
      )}
    >
      <span className="min-w-0 truncate">{tag}</span>
      {onRemove ? (
        <button
          type="button"
          disabled={disabled}
          aria-label={`Remove Tag ${tag}`}
          onClick={event => {
            event.stopPropagation();
            onRemove();
          }}
          className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[var(--purple-foreground)]/80 transition-colors hover:bg-[var(--purple-surface-strong)] hover:text-[var(--purple-foreground)] focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
        >
          <X className="size-3" aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
}
