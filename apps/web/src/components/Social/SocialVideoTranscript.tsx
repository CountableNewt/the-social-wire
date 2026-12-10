"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { VideoTranscriptCue } from "./useSocialVideoTranscript";

export function SocialVideoTranscript({ cues, currentTime, onSeek, onClose }: {
  cues: VideoTranscriptCue[];
  currentTime: number;
  onSeek: (time: number) => void;
  onClose: () => void;
}) {
  return (
    <aside aria-label="Transcript" className="flex min-h-0 min-w-0 flex-col overflow-hidden border-border bg-card text-card-foreground max-h-52 border-t @lg:max-h-[min(65dvh,32rem)] @lg:w-64 @lg:max-w-[38%] @lg:shrink-0 @lg:border-t-0 @lg:border-l">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <h3 className="text-sm font-semibold">Transcript</h3>
        <Button size="icon-sm" variant="ghost" aria-label="Close Transcript" onClick={onClose}><X /></Button>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2">
        {cues.length === 0 && <p className="p-2 text-sm text-muted-foreground">No caption lines available yet.</p>}
        {cues.map((cue, index) => {
          const active = currentTime >= cue.start && currentTime < cue.end;
          const seconds = Math.floor(cue.start);
          const timestamp = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
          return (
            <button key={`${cue.start}-${index}`} type="button" onClick={() => onSeek(cue.start)} aria-current={active ? "time" : undefined}
              className="relative block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-ring aria-current:bg-muted before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full aria-current:before:bg-primary">
              <span className="block font-mono text-xs text-muted-foreground">{timestamp}</span>
              <span className="whitespace-pre-line">{cue.text}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
