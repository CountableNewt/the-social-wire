"use client";

import { Avatar } from "@/components/shared/Avatar";
import {
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import type { DiscoveredPublication } from "@/lib/atprotoClient";
import type { SkyreaderList } from "@/lib/publicationProjectionClient";

type Props = {
  list?: SkyreaderList;
  rows: DiscoveredPublication[];
  selectedId: string;
  selectedPublication: string | null;
  loading: boolean;
  onSelectGroup: (id: string) => void;
  onSelectFeed: (id: string) => void;
};

export function SkyreaderListContents({
  list,
  rows,
  selectedId,
  selectedPublication,
  loading,
  onSelectGroup,
  onSelectFeed,
}: Props) {
  if (!list) {
    return (
      <SidebarMenuItem
        role="status"
        className="px-2 py-2 text-xs text-muted-foreground"
      >
        {loading
          ? "Loading Skyreader Feeds…"
          : "This Skyreader List Is Unavailable."}
      </SidebarMenuItem>
    );
  }

  const publications = new Map(rows.map((row) => [row.publicationId, row]));
  const categories = list.categories ?? [];
  const categorized = new Set(
    categories.flatMap((group) => group.publicationIds),
  );
  function feeds(ids: string[]) {
    return ids.map((id) => {
      const publication = publications.get(id);
      const title = publication?.title || "Feed";
      return (
        <SidebarMenuItem key={id}>
          <SidebarMenuButton
            aria-label={title}
            isActive={id === selectedPublication}
            onClick={() => onSelectFeed(id)}
          >
            <Avatar
              src={publication?.iconUrl || publication?.avatarUrl}
              alt=""
              size={20}
            />
            <span className="truncate">{title}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      );
    });
  }
  const ungrouped = list.publicationIds.filter((id) => !categorized.has(id));
  return (
    <SidebarMenuItem>
      <SidebarMenu aria-label="Skyreader Feeds">
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={selectedId === list.id && !selectedPublication}
            onClick={() => onSelectGroup(list.id)}
          >
            All Feeds
          </SidebarMenuButton>
        </SidebarMenuItem>
        {categories.map((category) => (
          <SidebarMenuItem key={category.id}>
            <SidebarMenuButton
              isActive={selectedId === category.id && !selectedPublication}
              onClick={() => onSelectGroup(category.id)}
            >
              <span className="truncate font-medium">{category.title}</span>
            </SidebarMenuButton>
            <SidebarMenu aria-label={category.title} className="pl-3">
              {feeds(category.publicationIds)}
            </SidebarMenu>
          </SidebarMenuItem>
        ))}
        {categories.length > 0 && ungrouped.length > 0 && (
          <SidebarMenuItem>
            <SidebarGroupLabel>Uncategorized</SidebarGroupLabel>
          </SidebarMenuItem>
        )}
        {feeds(ungrouped)}
        {!list.publicationIds.length && (
          <SidebarMenuItem className="px-2 py-2 text-xs text-muted-foreground">
            No Feeds Yet.
          </SidebarMenuItem>
        )}
      </SidebarMenu>
    </SidebarMenuItem>
  );
}
