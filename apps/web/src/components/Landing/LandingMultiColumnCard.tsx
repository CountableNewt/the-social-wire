import {
  ChevronDown,
  ChevronRight,
  Columns3,
  GripVertical,
  Heart,
  MessageCircle,
  PanelRight,
  Repeat2,
  Trash2,
  X,
} from "lucide-react";
import { MAX_COLUMNS } from "@/lib/multiColumn/types";

const SAVED_LAYOUTS = [
  { name: "Morning Desk", detail: "2 Columns · 3 Tabs", active: true },
  { name: "Writing Mode", detail: "2 Columns · 2 Tabs", active: false },
] as const;

export function LandingMultiColumnCard() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col gap-2.5 lg:flex-row lg:items-stretch"
    >
      {/* Sidebar Layouts trigger + Saved Layouts menu matching SidebarLayoutsTab */}
      <div className="flex flex-col gap-2 lg:w-52 lg:shrink-0">
        <div className="flex items-center gap-2 rounded-xl border border-primary/45 bg-primary/10 px-2.5 py-2 text-left">
          <Columns3 className="size-4 shrink-0 text-primary" />
          <div className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <span>Layouts</span>
              <span className="size-1.5 rounded-full bg-primary" />
            </span>
            <span className="truncate text-[11px] text-muted-foreground">
              Morning Desk • · 2/{MAX_COLUMNS}
            </span>
          </div>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        </div>

        <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm">
          <div className="flex items-center justify-between border-b border-border/70 px-3 py-2">
            <span className="text-xs font-semibold text-foreground">
              Saved Layouts
            </span>
            <span className="text-[11px] text-muted-foreground">
              2/{MAX_COLUMNS} Cols
            </span>
          </div>

          <div className="space-y-1 p-2">
            {SAVED_LAYOUTS.map((layout) => (
              <div
                key={layout.name}
                className={
                  layout.active
                    ? "flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2 py-1.5"
                    : "flex items-center gap-1 rounded-lg border border-transparent px-2 py-1.5"
                }
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Columns3 className="size-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-foreground">
                      {layout.name}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {layout.detail}
                    </p>
                  </div>
                </div>
                <span className="inline-flex size-5 items-center justify-center rounded text-muted-foreground">
                  <Trash2 className="size-3" />
                </span>
              </div>
            ))}
          </div>

          <div className="mt-auto border-t border-border/70 bg-muted/30 px-2.5 py-2">
            <p className="text-[10.5px] leading-snug text-muted-foreground">
              Drag any sidebar item left, center, or right to build up to{" "}
              {MAX_COLUMNS} columns.
            </p>
          </div>
        </div>
      </div>

      {/* Desktop workspace matching MultiColumnWorkspace + MultiColumnHeader + ColumnAccountPicker */}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-card/90 px-3 py-1.5 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <Columns3 className="size-3.5 shrink-0 text-primary" />
            <span className="truncate font-semibold text-foreground">
              Morning Desk
            </span>
            <span className="text-[11px] text-muted-foreground">· Edited</span>
            <span className="rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              2 / {MAX_COLUMNS} Columns
            </span>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            <span className="inline-flex h-7 items-center rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground">
              Update Saved
            </span>
            <span className="inline-flex h-7 items-center rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground">
              Single View
            </span>
          </div>
        </div>

        <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
          {/* Focused single-tab column: Subscribed */}
          <div className="relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-primary/50 bg-card shadow-sm">
            <div className="flex shrink-0 flex-col border-b border-border/70 bg-muted/45">
              <div className="flex h-9 items-center gap-1 px-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <GripVertical className="size-3.5 shrink-0 text-muted-foreground/70" />
                  <span className="truncate text-xs font-semibold text-foreground">
                    Subscribed
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1 text-muted-foreground">
                  <span className="inline-flex size-5 items-center justify-center rounded">
                    <PanelRight className="size-3.5" />
                  </span>
                  <span className="inline-flex size-5 items-center justify-center rounded">
                    <X className="size-3.5" />
                  </span>
                </div>
              </div>
              <div className="flex h-7 items-center justify-between gap-2 px-2.5">
                <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span className="size-4 shrink-0 rounded-full bg-primary/20 ring-1 ring-primary/35" />
                  <span className="truncate">@you.bsky.social</span>
                </span>
              </div>
            </div>

            <div className="flex flex-1 flex-col gap-2 p-2">
              <div className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-2.5 rounded-lg border border-[var(--purple-border)] bg-[var(--purple-surface)] p-2 ring-1 ring-[var(--purple-border)]">
                <div className="aspect-[1.08] w-full self-center rounded-md border border-border/70 bg-gradient-to-br from-primary/25 via-primary/12 to-muted" />
                <div className="flex min-w-0 flex-col justify-center gap-0.5">
                  <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                    <span className="size-2 shrink-0 rounded-[2px] bg-primary" />
                    <span className="truncate font-semibold text-foreground/85">
                      Leaflet
                    </span>
                    <span>•</span>
                    <span>Dec 27</span>
                  </div>
                  <p className="line-clamp-1 text-xs font-bold text-foreground">
                    Notes on Calm Reading
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-2.5 rounded-lg border border-border/75 bg-card/90 p-2 shadow-sm">
                <div className="aspect-[1.08] w-full self-center rounded-md border border-border/70 bg-gradient-to-br from-muted via-muted/70 to-primary/10" />
                <div className="flex min-w-0 flex-col justify-center gap-0.5">
                  <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                    <span className="size-2 shrink-0 rounded-[2px] bg-foreground/60" />
                    <span className="truncate font-semibold text-foreground/85">
                      Offprint
                    </span>
                    <span>•</span>
                    <span>Dec 26</span>
                  </div>
                  <p className="line-clamp-1 text-xs font-semibold text-foreground">
                    Weekend Essay Roundup
                  </p>
                </div>
              </div>
            </div>

            <div className="absolute inset-y-0 right-0 w-1 bg-primary/20" />
          </div>

          {/* Multi-tab column: Home | Notifications with ColumnAccountPicker */}
          <div className="relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border/75 bg-card">
            <div className="flex shrink-0 flex-col border-b border-border/70 bg-muted/45">
              <div className="flex h-9 items-stretch gap-1 border-b border-border/60 px-1.5">
                <div className="flex min-w-0 flex-1 items-end gap-1 pt-1.5">
                  <span className="relative -bottom-px flex h-7 shrink-0 items-center gap-1.5 rounded-t-lg border border-b-0 border-border/80 bg-card px-2 text-xs font-semibold text-foreground">
                    <span>Home</span>
                    <X className="size-3 text-muted-foreground" />
                  </span>
                  <span className="flex h-7 shrink-0 items-center gap-1.5 rounded-t-lg border border-b-0 border-transparent px-2 text-xs font-medium text-muted-foreground">
                    <span>Notifications</span>
                    <X className="size-3 opacity-70" />
                  </span>
                </div>
                <div className="flex shrink-0 items-center self-center text-muted-foreground">
                  <span className="inline-flex size-5 items-center justify-center rounded">
                    <PanelRight className="size-3.5" />
                  </span>
                </div>
              </div>

              <div className="flex h-7 items-center justify-between gap-2 bg-card px-2.5">
                <span className="relative inline-flex h-6 min-w-0 items-center gap-1.5 rounded-full border border-border/80 bg-card pl-1.5 pr-6 text-[11px] font-medium text-foreground">
                  <span className="size-4 shrink-0 rounded-full bg-primary/20 ring-1 ring-primary/35" />
                  <span className="truncate leading-none">@you.bsky.social</span>
                  <ChevronDown className="pointer-events-none absolute right-1.5 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
                </span>
              </div>
            </div>

            <div className="flex flex-1 flex-col gap-2 p-2">
              <div className="flex flex-col gap-2 rounded-2xl border border-border/80 bg-card p-3">
                <div className="flex items-center gap-2">
                  <span className="size-7 shrink-0 rounded-full bg-primary/20 ring-1 ring-primary/30" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold leading-tight text-foreground">
                      Maya Lin
                    </p>
                    <p className="truncate text-[10.5px] leading-tight text-muted-foreground">
                      @maya.bsky.social · 8m
                    </p>
                  </div>
                </div>
                <p className="line-clamp-2 text-xs leading-relaxed text-foreground/90">
                  Keeping my reading queue next to Bluesky makes morning
                  catch-up so much calmer.
                </p>
                <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <MessageCircle className="size-3" />4
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Repeat2 className="size-3" />7
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Heart className="size-3" />29
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
