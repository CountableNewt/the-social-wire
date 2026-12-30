"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Music } from "lucide-react";
import { loadTealListeningStatus } from "@/lib/tealListeningStatus";
import { TealFloatingNotes } from "./TealFloatingNotes";
import { TealListeningBadge } from "./TealListeningBadge";

type Props = {
  did: string;
  compact?: boolean;
  active?: boolean;
  className?: string;
};

export function ProfileTealListeningChip({ did, compact, active = true, className }: Props) {
  const query = useQuery({
    queryKey: ["actorTealListeningStatus", did],
    queryFn: ({ signal }) => loadTealListeningStatus(did, AbortSignal.any([signal, AbortSignal.timeout(10_000)])),
    enabled: active && !!did,
    staleTime: query => query.state.data
      ? Math.min(30_000, query.state.data.expiresAt - query.state.dataUpdatedAt)
      : 120_000,
    refetchInterval: query => query.state.data ? 30_000 : 120_000,
    select: value => value && value.expiresAt > Date.now() ? value : null,
    retry: false,
  });

  const status = query.data;
  const [expiredAt, setExpiredAt] = useState<number | null>(null);

  useEffect(() => {
    if (!status) return;
    const remaining = status.expiresAt - Date.now();
    const timer = setTimeout(() => setExpiredAt(status.expiresAt), Math.min(remaining, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [status]);

  if (!status || expiredAt === status.expiresAt) return null;

  const artistSummary = status.artists.join(", ");
  const label = artistSummary
    ? `Listening to ${status.trackName} by ${artistSummary} on teal.fm`
    : `Listening to ${status.trackName} on teal.fm`;
  if (compact) return <TealListeningBadge status={status} label={label} />;

  const tooltip = [
    artistSummary ? `${status.trackName} — ${artistSummary}` : status.trackName,
    status.releaseName,
    "via teal.fm",
  ].filter(Boolean).join(" · ");

  const chipClasses = "inline-flex max-w-full items-center gap-2 rounded-full border border-teal-500/30 bg-teal-500/10 py-1.5 pl-2 pr-3 text-left text-xs text-teal-950 transition-colors dark:text-teal-50";
  const content = <>
    <span className="relative grid size-7 shrink-0 place-items-center overflow-visible rounded-full bg-teal-500/15 text-teal-800 dark:text-teal-300">
      <TealFloatingNotes size="md" />
      <Music aria-hidden="true" className="size-4" />
    </span>
    <span className="min-w-0">
      <span className="block truncate text-[10px] font-medium text-teal-800 dark:text-teal-300">Now Playing · teal.fm</span>
      <span className="block truncate">
        <span className="font-semibold">{status.trackName}</span>
        {artistSummary ? <span> — {artistSummary}</span> : null}
      </span>
    </span>
    {status.url ? <ExternalLink aria-hidden="true" className="size-3 shrink-0" /> : null}
  </>;

  return <div className={`flex min-w-0 max-w-full ${className ?? "justify-center px-4"}`}>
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
