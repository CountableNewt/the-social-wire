"use client";

import { Headphones, Pause, Play } from "lucide-react";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuAction, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useOptionalPodcastPlayer } from "@/components/Podcasts/PodcastPlayerProvider";
import { useClientHydrated } from "@/hooks/useClientHydrated";
import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";

/** Podcasts destination with a play/pause shortcut for the episode in the player. */
export function SidebarPodcastsSection({ visible, active, onNavigate }: { visible: boolean; active: boolean; onNavigate: () => void }) {
  const restored = useOptionalPodcastPlayer();
  const hydrated = useClientHydrated();
  const player = hydrated ? restored : null;
  if (!visible || !podcastsEnabled()) return null;
  const episode = player?.nowPlaying?.episode;
  return <SidebarGroup className="pb-1 pt-1">
    <SidebarGroupLabel>Listen</SidebarGroupLabel>
    <SidebarMenu className="gap-0.5" aria-label="Podcasts">
      <SidebarMenuItem>
        <SidebarMenuButton type="button" tooltip="Podcasts" isActive={active} aria-current={active ? "page" : undefined} onClick={onNavigate}>
          <Headphones aria-hidden="true" />
          <span className="flex min-w-0 flex-col">
            <span>Podcasts</span>
            {episode ? <span className="truncate text-xs font-normal text-muted-foreground">{episode.title}</span> : null}
          </span>
        </SidebarMenuButton>
        {episode && player ? <SidebarMenuAction onClick={player.toggle} aria-label={player.playing ? `Pause ${episode.title}` : `Play ${episode.title}`}>
          {player.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </SidebarMenuAction> : null}
      </SidebarMenuItem>
    </SidebarMenu>
  </SidebarGroup>;
}
