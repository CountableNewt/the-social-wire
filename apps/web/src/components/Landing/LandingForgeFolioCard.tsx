import { ExternalLink, GitBranch, GitCommitHorizontal, Star } from "lucide-react";

function TangledMark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-3.5 shrink-0"
    >
      <path d="M8 8a4 4 0 1 1 8 0c0 4-8 4-8 8a4 4 0 1 0 8 0" />
      <circle cx="12" cy="12" r="9" opacity="0.32" />
    </svg>
  );
}

export function LandingForgeFolioCard() {
  return (
    <div aria-hidden="true" className="my-auto">
      <div className="forge-folio flex flex-col gap-2 overflow-hidden rounded-[18px] p-2">
        <div className="flex items-center justify-between gap-2 px-1.5 pt-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="forge-folio-mark flex size-6.5 shrink-0 items-center justify-center rounded-lg">
              <TangledMark />
            </span>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-xs font-bold leading-tight text-foreground">
                Tangled Repository
              </span>
              <span className="truncate font-mono text-[10.5px] leading-tight text-muted-foreground">
                tangled.sh
              </span>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-semibold tabular-nums text-foreground">
            <Star className="size-3 text-primary" />
            48
          </span>
        </div>

        <div className="forge-sheet overflow-hidden rounded-xl">
          <div className="flex flex-col gap-2.5 px-3.5 py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-mono text-[11px] text-muted-foreground">
                  countablenewt /
                </p>
                <p className="truncate text-sm font-bold leading-snug tracking-tight text-foreground">
                  the-social-wire
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-[10.5px] font-semibold text-muted-foreground">
                <GitBranch className="size-3 shrink-0" />
                main
              </span>
            </div>

            <p className="text-xs leading-relaxed text-muted-foreground">
              Rich repository, branch, commit, and language previews render
              natively whenever a Tangled link is shared in your feed.
            </p>

            <div className="space-y-1.5">
              <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full">
                <span className="w-[54%] bg-primary" />
                <span className="w-[28%] bg-sky-400" />
                <span className="w-[18%] bg-amber-400" />
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-primary" />
                  TypeScript 54%
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-sky-400" />
                  Go 28%
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-amber-400" />
                  Swift 18%
                </span>
              </div>
            </div>
          </div>

          <div className="forge-dock flex items-center justify-between gap-2 px-3.5 py-2">
            <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] text-muted-foreground">
              <GitCommitHorizontal className="size-3.5 shrink-0" />
              <span className="font-mono font-semibold text-foreground">
                25e8066
              </span>
              <span className="truncate">Redesign landing surfaces</span>
            </span>
            <span className="forge-btn-primary inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold">
              <ExternalLink className="size-3 shrink-0" />
              Open Repository
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
