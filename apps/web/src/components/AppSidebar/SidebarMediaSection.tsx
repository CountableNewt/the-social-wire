"use client";

import { TvMinimalPlay } from "lucide-react";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useMultiColumnLayoutOptional } from "@/contexts/MultiColumnLayoutContext";
import { PodcastSidebarItem } from "./PodcastSidebarItem";

export function SidebarMediaSection({ showStreams = true, showPodcasts, pathname, onNavigate }: {
  showStreams?: boolean;
  showPodcasts: boolean;
  pathname: string;
  onNavigate: (href: string) => void;
}) {
  const multiColumn = useMultiColumnLayoutOptional();
  const podcasts = showPodcasts;
  if (!showStreams && !podcasts) return null;
  const streamsActive = !multiColumn?.isMultiColumnActive && pathname === "/media/streams";
  const podcastsActive = !multiColumn?.isMultiColumnActive && (pathname === "/podcasts" || pathname.startsWith("/podcasts/"));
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
            onPointerDown={(event) => {
              multiColumn?.startSectionDrag(event, "media:streams", "Streams");
            }}
            onClick={() => {
              if (multiColumn?.wasJustDragging()) return;
              multiColumn?.exitMultiColumn();
              onNavigate("/media/streams");
            }}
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
