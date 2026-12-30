"use client";

import { useEffect, useState } from "react";
import { Disc, Disc3, ExternalLink, Music } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { TealListeningStatus } from "@/lib/tealListeningStatus";
import { TealFloatingNotes } from "./TealFloatingNotes";

function listeningProgress(status: TealListeningStatus, now: number): number {
  const duration = status.expiresAt - status.startedAt;
  if (duration <= 0) return 0;
  return Math.min(1, Math.max(0, (now - status.startedAt) / duration));
}

export function TealListeningBadge({ status, label }: { status: TealListeningStatus; label: string }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setNow(Date.now());
    setOpen(nextOpen);
  };

  useEffect(() => {
    if (!open) return;
    const interval = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(interval);
  }, [open, status.startedAt, status.expiresAt]);

  const progressPct = Math.round(listeningProgress(status, now) * 1000) / 10;

  return <Tooltip open={open} onOpenChange={handleOpenChange}>
    <TooltipTrigger
      type="button"
      delay={150}
      closeDelay={150}
      closeOnClick={false}
      onClick={event => { event.stopPropagation(); handleOpenChange(true); }}
      aria-label={label}
      className="relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center overflow-visible rounded-full bg-teal-500/15 text-teal-800 hover:bg-teal-500/25 focus-visible:outline-2 focus-visible:outline-ring dark:text-teal-300 after:absolute after:-inset-0.5"
    >
      <TealFloatingNotes size="sm" />
      <Music aria-hidden="true" className="size-3.5" />
    </TooltipTrigger>
    <TooltipContent
      role="tooltip"
      sideOffset={8}
      arrowClassName="hidden"
      onClick={event => event.stopPropagation()}
      className="block w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-teal-500/25 bg-popover p-0 text-popover-foreground shadow-lg ring-1 ring-teal-500/10"
    >
      <div className="overflow-hidden rounded-[inherit]">
        <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-r from-teal-500/12 to-transparent px-3 py-2 dark:from-teal-500/15">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-tight text-teal-700 dark:text-teal-300">
            <span aria-hidden="true" className="inline-flex h-2.5 items-end gap-[2px]">
              <span className="teal-eq-bar h-[5px] w-[2px] rounded-full bg-current" />
              <span className="teal-eq-bar h-2.5 w-[2px] rounded-full bg-current [animation-delay:220ms]" />
              <span className="teal-eq-bar h-[7px] w-[2px] rounded-full bg-current [animation-delay:440ms]" />
            </span>
            Now Playing
          </span>
          <span className="text-[11px] font-medium text-muted-foreground">teal.fm</span>
        </div>

        <div className="flex items-center gap-2.5 px-3 py-2.5">
          <div
            aria-hidden="true"
            className="grid size-10 shrink-0 place-items-center rounded-xl border border-teal-500/25 bg-gradient-to-br from-teal-500/25 to-teal-500/10 text-teal-700 dark:text-teal-300"
          >
            <Disc3 className="size-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5 [overflow-wrap:anywhere]">
            <p className="line-clamp-2 text-[13px] font-semibold leading-snug text-popover-foreground">
              {status.trackName}
            </p>
            {status.artists.length ? (
              <p className="truncate text-xs text-popover-foreground/85">
                {status.artists.join(", ")}
              </p>
            ) : null}
            {status.releaseName ? (
              <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <Disc aria-hidden="true" className="size-3 shrink-0" />
                <span className="truncate">{status.releaseName}</span>
              </p>
            ) : null}
          </div>
        </div>

        {status.url ? (
          <div className="flex items-center justify-between gap-2 border-t border-border/70 px-3 py-1.5 text-[11px]">
            <span className="text-muted-foreground">Listening Live</span>
            <a
              href={status.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={event => event.stopPropagation()}
              className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline focus-visible:outline-2 focus-visible:outline-ring dark:text-teal-300"
            >
              Open Track
              <ExternalLink aria-hidden="true" className="size-3" />
            </a>
          </div>
        ) : null}

        <div aria-hidden="true" className="h-[3px] w-full bg-border/60">
          <div
            data-testid="teal-listening-progress"
            className="h-full rounded-r-full bg-gradient-to-r from-teal-600 to-teal-400 transition-[width] duration-1000 ease-linear dark:from-teal-500 dark:to-teal-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    </TooltipContent>
  </Tooltip>;
}
