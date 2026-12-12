"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Music } from "lucide-react";
import { loadTealListeningStatus } from "@/lib/tealListeningStatus";

export function ProfileTealListeningChip({ did }: { did: string }) {
  const query = useQuery({
    queryKey: ["actorTealListeningStatus", did],
    queryFn: ({ signal }) => loadTealListeningStatus(did, signal),
    enabled: !!did,
    staleTime: 60_000,
    retry: false,
  });

  const status = query.data;
  const [expiredAt, setExpiredAt] = useState<number | null>(null);

  useEffect(() => {
    if (!status) return;
    const remaining = status.expiresAt - Date.now();
    if (remaining <= 0) {
      const immediate = setTimeout(() => setExpiredAt(status.expiresAt), 0);
      return () => clearTimeout(immediate);
    }
    const timer = setTimeout(() => setExpiredAt(status.expiresAt), Math.min(remaining, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [status]);

  if (!status || expiredAt === status.expiresAt) return null;

  const artistSummary = status.artists.join(", ");
  const label = artistSummary
    ? `Listening to ${status.trackName} by ${artistSummary} on teal.fm`
    : `Listening to ${status.trackName} on teal.fm`;
  const tooltip = [
    artistSummary ? `${status.trackName} — ${artistSummary}` : status.trackName,
    status.releaseName,
    "via teal.fm",
  ].filter(Boolean).join(" · ");

  const chipClasses = "inline-flex max-w-full items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-500/10 px-3 py-1 text-xs text-foreground transition-colors";
  const content = <>
    <Music aria-hidden="true" className="size-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
    <span className="min-w-0 truncate">
      <span className="font-medium">{status.trackName}</span>
      {artistSummary ? <span className="text-muted-foreground"> — {artistSummary}</span> : null}
    </span>
    <span className="shrink-0 rounded-full bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-medium text-teal-700 dark:text-teal-300">teal.fm</span>
    {status.url ? <ExternalLink aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" /> : null}
  </>;

  return <div className="flex max-w-full justify-center px-4">
    {status.url ? (
      <a
        href={status.url}
        target="_blank"
        rel="noopener noreferrer"
        title={tooltip}
        aria-label={label}
        className={`${chipClasses} hover:bg-teal-500/15 focus-visible:outline-2 focus-visible:outline-ring`}
      >
        {content}
      </a>
    ) : (
      <div
        role="status"
        title={tooltip}
        aria-label={label}
        className={chipClasses}
      >
        {content}
      </div>
    )}
  </div>;
}
