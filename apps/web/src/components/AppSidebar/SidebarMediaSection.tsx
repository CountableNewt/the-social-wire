"use client";

import { TvMinimalPlay } from "lucide-react";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { PodcastSidebarItem } from "./PodcastSidebarItem";
import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";

export function SidebarMediaSection({ showStreams = true, showPodcasts, pathname, onNavigate }: {
  showStreams?: boolean;
  showPodcasts: boolean;
  pathname: string;
  onNavigate: (href: string) => void;
}) {
  const podcasts = showPodcasts && podcastsEnabled();
  if (!showStreams && !podcasts) return null;
  const streamsActive = pathname === "/media/streams";
  const podcastsActive = pathname === "/podcasts" || pathname.startsWith("/podcasts/");
  return (
    <SidebarGroup className="pb-1 pt-1">
      <SidebarGroupLabel>Media</SidebarGroupLabel>
      <SidebarMenu className="gap-0.5" aria-label="Media">
        {showStreams && <SidebarMenuItem>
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
        </SidebarMenuItem>}
        {podcasts && (
          <PodcastSidebarItem active={podcastsActive} onNavigate={() => onNavigate("/podcasts")} />
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}
