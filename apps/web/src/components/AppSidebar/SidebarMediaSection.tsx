"use client";

import { Headphones, Pause, Play, TvMinimalPlay } from "lucide-react";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuAction, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useOptionalPodcastPlayer } from "@/components/Podcasts/PodcastPlayerProvider";
import { useClientHydrated } from "@/hooks/useClientHydrated";
import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";

export function SidebarMediaSection({ showPodcasts, pathname, onNavigate }: {
  showPodcasts: boolean;
  pathname: string;
  onNavigate: (href: string) => void;
}) {
  const restored = useOptionalPodcastPlayer();
  const player = useClientHydrated() ? restored : null;
  const episode = player?.nowPlaying?.episode;
  const streamsActive = pathname === "/media/streams";
  const podcastsActive = pathname === "/podcasts" || pathname.startsWith("/podcasts/");
  return (
    <SidebarGroup className="pb-1 pt-1">
      <SidebarGroupLabel>Media</SidebarGroupLabel>
      <SidebarMenu className="gap-0.5" aria-label="Media">
        <SidebarMenuItem>
          <SidebarMenuButton
            type="button"
            tooltip="Streams"
            isActive={streamsActive}
            aria-current={streamsActive ? "page" : undefined}
            onClick={() => onNavigate("/media/streams")}
          >
            <TvMinimalPlay aria-hidden="true" />
            <span>Streams</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        {showPodcasts && podcastsEnabled() && (
          <SidebarMenuItem>
            <SidebarMenuButton
              type="button"
              tooltip="Podcasts"
              isActive={podcastsActive}
              aria-current={podcastsActive ? "page" : undefined}
              onClick={() => onNavigate("/podcasts")}
            >
              <Headphones aria-hidden="true" />
              <span className="flex min-w-0 flex-col">
                <span>Podcasts</span>
                {episode ? <span className="truncate text-xs font-normal text-muted-foreground">{episode.title}</span> : null}
              </span>
            </SidebarMenuButton>
            {episode && player && (
              <SidebarMenuAction onClick={player.toggle} aria-label={player.playing ? `Pause ${episode.title}` : `Play ${episode.title}`}>
                {player.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
              </SidebarMenuAction>
            )}
          </SidebarMenuItem>
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}
