"use client";

import { useEffect, useRef, useState } from "react";
import type { moderateProfile } from "@atproto/api";
import { ProfileTealListeningChip } from "@/components/Account/ProfileTealListeningChip";

type Props = {
  did: string;
  decision: ReturnType<typeof moderateProfile>;
  compact?: boolean;
  className?: string;
};

export function SocialListeningStatus({ did, decision, compact, className }: Props) {
  const marker = useRef<HTMLSpanElement>(null);
  const [visibility, setVisibility] = useState<"unseen" | "visible" | "away">("unseen");
  const withheld = [decision.ui("profileList"), decision.ui("contentView"), decision.ui("displayName"), decision.ui("contentMedia")]
    .some(ui => ui.filter || ui.blur || ui.noOverride);

  useEffect(() => {
    // Observe the existing identity row so an absent status takes up no space.
    const row = marker.current?.parentElement;
    if (!row || typeof IntersectionObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout>;
    const observer = new IntersectionObserver(entries => {
      clearTimeout(timer);
      // Skip authors that pass through the viewport during a quick scroll.
      if (entries.at(-1)?.isIntersecting) timer = setTimeout(() => setVisibility("visible"), 150);
      // Keep loaded pills in the layout to preserve the scroll position.
      else setVisibility(previous => compact || previous === "unseen" ? "unseen" : "away");
    });
    observer.observe(row);
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, [withheld, compact]);

  if (withheld) return null;
  return <>
    <span ref={marker} hidden />
    {visibility !== "unseen" ? <ProfileTealListeningChip active={visibility === "visible"} did={did} compact={compact} className={className} /> : null}
  </>;
}
