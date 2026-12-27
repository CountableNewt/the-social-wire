"use client";

import { useState } from "react";
import { Music } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { TealListeningStatus } from "@/lib/tealListeningStatus";

export function TealListeningBadge({ status, label }: { status: TealListeningStatus; label: string }) {
  const [open, setOpen] = useState(false);
  return <Tooltip open={open} onOpenChange={setOpen}>
    <TooltipTrigger
      type="button"
      delay={150}
      closeOnClick={false}
      onClick={event => { event.stopPropagation(); setOpen(true); }}
      aria-label={label}
      className="relative inline-flex size-5 shrink-0 after:absolute after:-inset-0.5 cursor-pointer items-center justify-center rounded-full bg-teal-500/15 text-teal-800 hover:bg-teal-500/25 focus-visible:outline-2 focus-visible:outline-ring dark:text-teal-300"
    >
      <Music aria-hidden="true" className="size-3.5" />
    </TooltipTrigger>
    <TooltipContent role="tooltip" className="block max-w-[min(20rem,calc(100vw-2rem))] whitespace-normal rounded-xl py-2 [overflow-wrap:anywhere]">
      <p className="mb-1 text-[11px] font-medium text-teal-300 dark:text-teal-800">Now Playing · teal.fm</p>
      <p className="font-semibold">{status.trackName}</p>
      {status.artists.length ? <p>{status.artists.join(", ")}</p> : null}
      {status.releaseName ? <p className="opacity-80">{status.releaseName}</p> : null}
    </TooltipContent>
  </Tooltip>;
}
