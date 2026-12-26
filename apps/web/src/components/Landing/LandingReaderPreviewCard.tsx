import { floatingGlassClasses } from "@/components/shared/floatingChromeStyles";
import { cn } from "@/lib/utils";

export function LandingReaderPreviewCard() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2.5">
      <div
        className={cn(
          floatingGlassClasses,
          "flex items-center justify-between gap-2 px-3 py-2",
        )}
      >
        <span className="text-sm font-bold tracking-tight text-foreground">
          Subscribed
        </span>
        <div className="flex items-center gap-1">
          <span className="px-2 py-1 text-[11px] font-semibold text-muted-foreground">
            All
          </span>
          <span className="relative px-2 py-1 text-[11px] font-semibold text-[var(--purple-foreground)] after:absolute after:inset-x-1.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary">
            Unread
          </span>
        </div>
      </div>

      <div className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-3 rounded-lg border border-[var(--purple-border)] bg-[var(--purple-surface)] p-2.5 shadow-[var(--purple-glow-selected)] ring-1 ring-[var(--purple-border)]">
        <div className="relative aspect-[1.08] w-full self-center overflow-hidden rounded-md border border-border/70 bg-gradient-to-br from-primary/25 via-primary/12 to-muted">
          <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-primary ring-2 ring-background" />
        </div>
        <div className="flex min-w-0 flex-col justify-center gap-0.5">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="size-2.5 shrink-0 rounded-[3px] bg-primary" />
            <span className="truncate font-semibold text-foreground/85">
              pckt
            </span>
            <span>•</span>
            <span>Dec 26</span>
          </div>
          <p className="line-clamp-1 text-sm font-bold leading-snug text-foreground">
            Folders, Lists &amp; Synced Unread Counts
          </p>
          <p className="line-clamp-2 text-xs leading-4 text-muted-foreground">
            Follow writers from Leaflet, pckt, Offprint, and RSS in one tidy queue.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-3 rounded-lg border border-border/75 bg-card/90 p-2.5 shadow-sm">
        <div className="relative aspect-[1.08] w-full self-center overflow-hidden rounded-md border border-border/70 bg-gradient-to-br from-muted via-muted/70 to-primary/10" />
        <div className="flex min-w-0 flex-col justify-center gap-0.5">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="size-2.5 shrink-0 rounded-[3px] bg-foreground/60" />
            <span className="truncate font-semibold text-foreground/85">
              L@tr Link
            </span>
            <span>•</span>
            <span>Saved</span>
          </div>
          <p className="line-clamp-1 text-sm font-semibold leading-snug text-foreground">
            Save Links Now, Read Cleanly Later
          </p>
          <p className="line-clamp-2 text-xs leading-4 text-muted-foreground">
            Keep articles out of your tabs and archive them when you finish.
          </p>
        </div>
      </div>
    </div>
  );
}
