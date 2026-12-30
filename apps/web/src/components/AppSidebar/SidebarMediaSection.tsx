"use client";

import { Boxes, TvMinimalPlay } from "lucide-react";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useMultiColumnLayoutOptional } from "@/contexts/MultiColumnLayoutContext";
import { PodcastSidebarItem } from "./PodcastSidebarItem";

export function SidebarMediaSection({ showStreams = true, showMinis = true, showPodcasts, pathname, onNavigate }: {
  showStreams?: boolean;
  showMinis?: boolean;
  showPodcasts: boolean;
  pathname: string;
  onNavigate: (href: string) => void;
}) {
  const multiColumn = useMultiColumnLayoutOptional();
  const podcasts = showPodcasts;
  if (!showStreams && !showMinis && !podcasts) return null;
  const streamsActive = !multiColumn?.isMultiColumnActive && pathname === "/media/streams";
  const minisActive = !multiColumn?.isMultiColumnActive && pathname === "/media/minis";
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
        {showMinis && <SidebarMenuItem>
          <SidebarMenuButton
            type="button"
            tooltip="Minis"
            isActive={minisActive}
            aria-current={minisActive ? "page" : undefined}
            onPointerDown={(event) => {
              multiColumn?.startSectionDrag(event, "media:minis", "Minis");
            }}
            onClick={() => {
              if (multiColumn?.wasJustDragging()) return;
              multiColumn?.exitMultiColumn();
              onNavigate("/media/minis");
            }}
          >
            <Boxes aria-hidden="true" />
            <span>Minis</span>
          </SidebarMenuButton>
        </SidebarMenuItem>}
        {podcasts && (
          <PodcastSidebarItem active={podcastsActive} onNavigate={() => onNavigate("/podcasts")} />
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}
