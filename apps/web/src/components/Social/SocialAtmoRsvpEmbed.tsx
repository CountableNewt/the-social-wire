"use client";
import { useContext, useEffect, useState, type ReactNode } from "react";
import type { AppBskyEmbedExternal } from "@atproto/api";
import { useAuth } from "@/hooks/useAuth";
import { useAtmoRsvpEmbed } from "@/hooks/useAtmoRsvpEmbed";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { socialHttpsUrl } from "./socialUrls";
import { SocialFeedViewportContext } from "./SocialFeedViewportContext";
import { SocialFeedViewportBoundary } from "./SocialFeedViewportBoundary";
import { AtmoRsvpTicket } from "./AtmoRsvpTicket";

const CLOCK_TICK_MS = 30_000;

/** atmo.rsvp event ticket with Going/Interested RSVP, live state and followed responders; falls back to the link card. */
export function SocialAtmoRsvpEmbed({ external, href, fallback }: {
  external: AppBskyEmbedExternal.ViewExternal; href: string; fallback: ReactNode;
}) {
  const viewport = useContext(SocialFeedViewportContext);
  const { data, viewerReady, rsvp } = useAtmoRsvpEmbed(href, true);
  // Event details arrive after the link card paints, so this boundary owns the height change.
  const bounded = (node: ReactNode) => viewport ? <SocialFeedViewportBoundary {...viewport}>{node}</SocialFeedViewportBoundary> : node;
  if (!data) return bounded(fallback);
  return bounded(<ConnectedTicket href={href} thumb={socialHttpsUrl(external.thumb)} data={data} viewerReady={viewerReady} rsvp={rsvp} />);
}

function ConnectedTicket({ data, href, thumb, rsvp, viewerReady }: {
  data: NonNullable<ReturnType<typeof useAtmoRsvpEmbed>["data"]>; href: string; thumb?: string;
  viewerReady: boolean; rsvp: ReturnType<typeof useAtmoRsvpEmbed>["rsvp"];
}) {
  const { session } = useAuth();
  const now = useClock();
  return <AtmoRsvpTicket data={data} href={href} thumb={thumb} now={now}
    disabled={!session || !viewerReady || rsvp.isPending} onRsvp={status => rsvp.mutate(status)}
    error={rsvp.isError ? rsvpErrorMessage(rsvp.error) : undefined} />;
}

/** Re-renders periodically so countdowns, live state and progress stay current. */
function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function rsvpErrorMessage(error: unknown): string {
  const message = socialErrorMessage(error);
  return message === "This social feed could not be loaded. Please retry." ? "Unable to update your RSVP. Please retry." : message;
}
