import { Columns3, GripVertical, Layers, Newspaper, PenSquare, Sparkles } from "lucide-react";

const savedLayoutPills = [
  { name: "Morning Desk", meta: "3/4 Cols", active: true },
  { name: "Writing Mode", meta: "2/4 Cols", active: false },
  { name: "News & Social", meta: "3/4 Cols", active: false },
] as const;

export function LandingMultiColumnCard() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/80 bg-card/85 px-3 py-2 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
            <Columns3 className="size-3.5" />
          </span>
          <span className="text-xs font-bold tracking-tight text-foreground">
            Saved Layouts
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {savedLayoutPills.map((layout) => (
            <span
              key={layout.name}
              className={
                layout.active
                  ? "inline-flex items-center gap-1.5 rounded-lg border border-primary/45 bg-primary/12 px-2.5 py-1 text-[11px] font-semibold text-foreground"
                  : "inline-flex items-center gap-1.5 rounded-lg border border-border/75 bg-muted/55 px-2.5 py-1 text-[11px] font-medium text-muted-foreground"
              }
            >
              <span>{layout.name}</span>
              <span className="text-[10px] opacity-75">{layout.meta}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-3">
        <div className="flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card/95 shadow-sm">
          <div className="flex h-8 items-center justify-between gap-1.5 border-b border-border/70 bg-muted/45 px-2.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <GripVertical className="size-3 shrink-0 text-muted-foreground/70" />
              <span className="truncate text-[11px] font-semibold text-foreground">
                Subscribed
              </span>
            </div>
            <span className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--purple-foreground)]">
              12
            </span>
          </div>
          <div className="flex flex-col gap-2 p-2.5">
            <div className="rounded-lg border border-[var(--purple-border)] bg-[var(--purple-surface)] p-2">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-muted-foreground">
                <Newspaper className="size-3 text-primary" />
                <span>Leaflet</span>
              </div>
              <p className="mt-1 line-clamp-1 text-xs font-semibold text-foreground">
                Notes on Calm Reading
              </p>
            </div>
            <div className="rounded-lg border border-border/70 bg-muted/35 p-2">
              <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
                <Newspaper className="size-3" />
                <span>Offprint</span>
              </div>
              <p className="mt-1 line-clamp-1 text-xs font-medium text-foreground/90">
                Weekend Essay Roundup
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card/95 shadow-sm">
          <div className="flex h-8 items-end gap-1 border-b border-border/70 bg-muted/45 px-2 pt-1">
            <span className="relative -bottom-px flex h-6.5 items-center rounded-t-md border border-b-0 border-border/80 bg-card px-2 text-[11px] font-semibold text-foreground">
              Home
            </span>
            <span className="flex h-6.5 items-center px-2 text-[11px] font-medium text-muted-foreground">
              Notifications
            </span>
          </div>
          <div className="flex flex-col gap-2 p-2.5">
            <div className="rounded-lg border border-border/70 bg-muted/35 p-2">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-foreground/85">
                <Sparkles className="size-3 text-primary" />
                <span>Bluesky</span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                Live conversation right next to your reading queue.
              </p>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border/60 bg-background/70 px-2 py-1.5 text-[10.5px] text-muted-foreground">
              <span>2 new replies</span>
              <span className="font-semibold text-[var(--purple-foreground)]">
                Open
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card/95 shadow-sm">
          <div className="flex h-8 items-center justify-between gap-1.5 border-b border-border/70 bg-muted/45 px-2.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <GripVertical className="size-3 shrink-0 text-muted-foreground/70" />
              <span className="truncate text-[11px] font-semibold text-foreground">
                Articles
              </span>
            </div>
            <Layers className="size-3 shrink-0 text-muted-foreground" />
          </div>
          <div className="flex flex-col gap-2 p-2.5">
            <div className="rounded-lg border border-border/70 bg-muted/35 p-2">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-foreground/85">
                <PenSquare className="size-3 text-primary" />
                <span>Draft in Progress</span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                Draft and schedule essays without losing your place.
              </p>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border/60 bg-background/70 px-2 py-1.5 text-[10.5px] text-muted-foreground">
              <span>Saved to drafts</span>
              <span className="size-1.5 rounded-full bg-primary" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
