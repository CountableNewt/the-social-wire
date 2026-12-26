import { Columns3, ExternalLink, GitBranch } from "lucide-react";

export function LandingForgeFolioCard() {
  return (
    <div aria-hidden="true" className="my-auto flex flex-col gap-2.5">
      <div className="flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2">
        <Columns3 className="size-4 shrink-0 text-primary" />
        <div className="min-w-0">
          <p className="text-xs font-semibold leading-tight text-foreground">
            Saved Layouts
          </p>
          <p className="text-[11px] leading-tight text-muted-foreground">
            News, Bluesky, and Articles side by side
          </p>
        </div>
      </div>

      <div className="forge-folio flex flex-col gap-2 overflow-hidden rounded-[18px] p-2">
        <div className="flex items-center justify-between gap-2 px-1.5 pt-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="forge-folio-mark flex size-6.5 shrink-0 items-center justify-center rounded-lg">
              <GitBranch className="size-3.5 shrink-0" />
            </span>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-xs font-bold leading-tight text-foreground">
                the-social-wire
              </span>
              <span className="truncate font-mono text-[10.5px] leading-tight text-muted-foreground">
                Tangled &middot; main
              </span>
            </div>
          </div>
        </div>

        <div className="forge-sheet overflow-hidden rounded-xl">
          <div className="flex flex-col gap-2.5 px-3.5 py-3">
            <p className="text-xs leading-relaxed text-muted-foreground">
              Browse Tangled projects with language breakdowns right alongside your
              publications and social feeds.
            </p>
            <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full">
              <span className="w-[54%] bg-primary" />
              <span className="w-[28%] bg-sky-400" />
              <span className="w-[18%] bg-amber-400" />
            </div>
          </div>

          <div className="forge-dock flex items-center justify-between gap-2 px-3.5 py-2">
            <span className="text-[11px] text-muted-foreground">
              TypeScript &middot; Go &middot; Swift
            </span>
            <span className="forge-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold">
              <ExternalLink className="size-3 shrink-0" />
              Open Project
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
