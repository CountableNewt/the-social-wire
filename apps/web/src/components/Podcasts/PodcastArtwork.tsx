"use client";

import { useState } from "react";
import { Podcast } from "lucide-react";
import { cn } from "@/lib/utils";

/** Publisher artwork, shown in whatever format the feed provides. */
export function PodcastArtwork({ src, alt = "", className }: { src?: string; alt?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <div aria-hidden={alt ? undefined : true} role={alt ? "img" : undefined} aria-label={alt || undefined}
      className={cn("flex shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground", className)}>
      <Podcast className="size-1/2" aria-hidden="true" />
    </div>;
  }
  // eslint-disable-next-line @next/next/no-img-element -- arbitrary publisher hosts are not configured for next/image.
  return <img src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)}
    className={cn("shrink-0 rounded-lg bg-muted object-cover", className)} />;
}
