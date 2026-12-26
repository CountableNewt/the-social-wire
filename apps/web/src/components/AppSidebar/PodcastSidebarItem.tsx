"use client";

import { Headphones, Pause, Play } from "lucide-react";
import { PodcastMiniPlayer } from "@/components/Podcasts/PodcastMiniPlayer";
import { useOptionalPodcastPlayer } from "@/components/Podcasts/PodcastPlayerProvider";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { SidebarMenuAction, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useMultiColumnLayoutOptional } from "@/contexts/MultiColumnLayoutContext";
import { useClientHydrated } from "@/hooks/useClientHydrated";

export function PodcastSidebarItem({ active, onNavigate }: { active: boolean; onNavigate: () => void }) {
  const player = useOptionalPodcastPlayer();
  const multiColumn = useMultiColumnLayoutOptional();
  const hydrated = useClientHydrated();
  const episode = hydrated ? player?.nowPlaying?.episode : undefined;
  const selected = !multiColumn?.isMultiColumnActive && active;
  const destination = <SidebarMenuButton
    type="button"
    tooltip={episode ? undefined : "Podcasts"}
    size={episode ? "lg" : "default"}
    isActive={selected}
    aria-current={selected ? "page" : undefined}
    onPointerDown={(event) => {
      multiColumn?.startSectionDrag(event, "media:podcasts", "Podcasts");
    }}
    onClick={() => {
      if (multiColumn?.wasJustDragging()) return;
      multiColumn?.exitMultiColumn();
      onNavigate();
    }}
  >
    <Headphones aria-hidden="true" />
    <span className="flex min-w-0 flex-col">
      <span>Podcasts</span>
      {episode && <span className="truncate text-xs font-normal text-muted-foreground">{episode.title}</span>}
    </span>
  </SidebarMenuButton>;

  return <SidebarMenuItem>
    {episode && player ? <>
      <HoverCard>
        <HoverCardTrigger delay={200} closeDelay={300} render={destination} />
        <HoverCardContent side="right" sideOffset={10} alignOffset={0}
          className="max-h-(--available-height) w-[22rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl p-4 shadow-lg">
          <PodcastMiniPlayer />
        </HoverCardContent>
      </HoverCard>
      <SidebarMenuAction onClick={player.toggle} aria-label={player.playing ? `Pause ${episode.title}` : `Play ${episode.title}`}>
        {player.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </SidebarMenuAction>
    </> : destination}
  </SidebarMenuItem>;
}
