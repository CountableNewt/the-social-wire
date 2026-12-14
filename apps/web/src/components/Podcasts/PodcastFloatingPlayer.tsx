"use client";

import { lazy, Suspense, useState } from "react";
import { usePathname } from "next/navigation";
import type { NowPlaying } from "./PodcastPlayerProvider";
import { PodcastMiniPlayer } from "./PodcastMiniPlayer";
import styles from "./PodcastFloatingPlayer.module.css";

const EpisodeDialog = lazy(() => import("./PodcastEpisodeDialog").then(module => ({ default: module.PodcastEpisodeDialog })));

export default function PodcastFloatingPlayer({ current, viewerDid, onClose }: {
  current: NowPlaying;
  viewerDid: string;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const [expandedOn, setExpandedOn] = useState<string | null>(null);
  if (expandedOn && expandedOn !== pathname) setExpandedOn(null);

  const { episode, show } = current;
  return <>
    <div className={`${styles.player} fixed z-45 overflow-y-auto overscroll-contain rounded-2xl border bg-popover p-3 text-popover-foreground shadow-2xl`}>
      <PodcastMiniPlayer floating={{ expand: () => setExpandedOn(pathname), close: onClose }} />
    </div>
    {expandedOn && <Suspense fallback={null}>
      <EpisodeDialog key={episode.id} viewerDid={viewerDid} episode={episode}
        show={{ id: episode.showId, visibility: episode.visibility, ...show }} onClose={() => setExpandedOn(null)} />
    </Suspense>}
  </>;
}
