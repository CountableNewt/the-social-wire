"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** Callers key the boundary by post revision and moderation settings. */
export function SocialContentWarning({ decision, label, children }: {
  decision: { filter: boolean; blur: boolean; noOverride: boolean };
  label: "Post" | "Quoted Post" | "Media";
  children: ReactNode;
}) {
  const terms = useSocialTerminology();
  const displayLabel = label === "Media" ? label : label === "Post" ? terms.post : `Quoted ${terms.post}`;
  const [revealed, setRevealed] = useState(false);
  if (decision.filter || decision.noOverride) return <p className="rounded-xl border p-3 text-sm text-muted-foreground">{displayLabel} Withheld By Your Moderation Settings.</p>;
  if (!decision.blur) return children;
  return <div className="flex min-w-0 flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
      <p className="text-sm text-muted-foreground">{displayLabel} Content Warning</p>
      <Button variant="outline" size="sm" aria-expanded={revealed} onClick={event => {
        event.stopPropagation();
        setRevealed(value => !value);
      }}>{revealed ? `Hide ${displayLabel}` : `Show ${displayLabel}`}</Button>
    </div>
    {revealed ? children : null}
  </div>;
}
