"use client";

import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { AppBskyFeedDefs } from "@atproto/api";
import { localizedSocialLabel } from "@/lib/socialModerationClient";
import type { SocialModerationOpts } from "@/lib/socialModerationTypes";
import { socialPostLabels, type SocialPostLabel } from "@/lib/socialPostLabels";
import { SocialLabelerAvatar } from "./SocialLabelerAvatar";
import { SocialPostLabelsDialog } from "./SocialPostLabels";
import { SocialShinyHeaderSparkles } from "./SocialShinySparkles";

const DEFAULT_MX = 82;
const DEFAULT_MY = 16;

function setLightPosition(rim: HTMLDivElement | null, frame: HTMLDivElement | null, xPct: number, yPct: number) {
  if (frame) {
    frame.style.setProperty("--mx", `${xPct.toFixed(1)}%`);
    frame.style.setProperty("--my", `${yPct.toFixed(1)}%`);
  }
  if (rim) {
    const angle = 95 + (xPct - 50) * 0.85 + (yPct - 50) * 0.35;
    rim.style.setProperty("--foil-angle", `${angle.toFixed(1)}deg`);
  }
}

export function SocialShinyPostFolio({
  post,
  moderation,
  shinyLabel,
  children,
}: {
  post: AppBskyFeedDefs.PostView;
  moderation: SocialModerationOpts;
  shinyLabel: SocialPostLabel;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rimRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const languages = typeof navigator === "undefined" ? ["en"] : navigator.languages;
  const labelText = localizedSocialLabel(shinyLabel.definition, languages);
  const sourceName = shinyLabel.displayName || "Shiny Posts!";
  const allLabels = socialPostLabels(post, moderation);

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = ((event.clientX - rect.left) / rect.width) * 100;
    const yPct = ((event.clientY - rect.top) / rect.height) * 100;
    setLightPosition(rimRef.current, frame, xPct, yPct);
  }

  function handlePointerLeave() {
    setLightPosition(rimRef.current, frameRef.current, DEFAULT_MX, DEFAULT_MY);
  }

  return (
    <div ref={rimRef} data-shiny-post="true" className="shiny-folio-rim min-w-0 shrink-0">
      <div
        ref={frameRef}
        className="shiny-folio-frame"
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
      >
        <div className="relative z-1 flex items-center justify-between gap-2 px-2.5 pt-1 pb-2 text-xs font-semibold text-foreground">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <SocialShinyHeaderSparkles />
            <span className="truncate">{labelText.name}</span>
            <span className="shrink-0 font-mono text-[10.5px] font-medium text-muted-foreground">· 1 in 8,192</span>
          </span>
          <SocialPostLabelsDialog labels={allLabels} open={open} onOpenChange={setOpen}>
            <button
              type="button"
              className="shiny-folio-source inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors"
              onClick={event => {
                event.stopPropagation();
                setOpen(true);
              }}
            >
              <SocialLabelerAvatar avatar={shinyLabel.avatar} />
              <span>{sourceName}</span>
            </button>
          </SocialPostLabelsDialog>
        </div>
        {children}
      </div>
    </div>
  );
}
