"use client";

import { articleTopics, type TopicNavigation } from "@/lib/articleTopics";
import { Newspaper, Users } from "lucide-react";

import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import type { DiscoveredPublication } from "@/lib/atprotoClient";
import type { ReaderNavigationFeed } from "@/lib/feedPreferences";
import type { PublicationTab } from "./appSidebarConstants";
import { SidebarCountBadge } from "./SidebarCountBadge";
import { SidebarReadBulkMenuWrap } from "./SidebarReadBulkMenuWrap";
import { useMultiColumnLayoutOptional } from "@/contexts/MultiColumnLayoutContext";

export function PublicationTabs({
  topics,
  visibleFeeds,
  activeTab,
  onTabChange,
  subscribedUnread,
  followingUnread,
  showSubscribedUnreadCount = true,
  showFollowingUnreadCount = true,
  subscribedPublications = [],
  followingPublications = [],
}: {
  topics?: TopicNavigation;
  visibleFeeds?: ReadonlySet<ReaderNavigationFeed>;
  activeTab: PublicationTab | null;
  onTabChange: (tab: PublicationTab) => void;
  subscribedUnread?: number;
  followingUnread?: number;
  showSubscribedUnreadCount?: boolean;
  showFollowingUnreadCount?: boolean;
  subscribedPublications?: DiscoveredPublication[];
  followingPublications?: DiscoveredPublication[];
}) {
  const multiColumn = useMultiColumnLayoutOptional();
  if (
    !topics && visibleFeeds &&
    !(["subscribed", "following"] as const).some((feed) => visibleFeeds.has(feed))
  )
    return null;
  return (
    <SidebarGroup className="pb-1 pt-1">
      <SidebarGroupLabel>News</SidebarGroupLabel>
      <SidebarMenu
        className="gap-0.5"
        role="tablist"
        aria-label="News"
      >
        {visibleFeeds?.has("subscribed") !== false ? (
          <SidebarMenuItem>
            <SidebarReadBulkMenuWrap
              publications={subscribedPublications}
              gatewayScopes={[{ kind: "subscribed" }]}
              scopeName="Subscribed"
            >
              <SidebarMenuButton
                type="button"
                role="tab"
                aria-selected={!multiColumn?.isMultiColumnActive && activeTab === "subscribed"}
                isActive={!multiColumn?.isMultiColumnActive && activeTab === "subscribed"}
                onPointerDown={(event) => {
                  multiColumn?.startSectionDrag(event, "reader:subscribed", "Subscribed");
                }}
                onClick={() => {
                  if (multiColumn?.wasJustDragging()) return;
                  multiColumn?.exitMultiColumn();
                  onTabChange("subscribed");
                }}
                title={showSubscribedUnreadCount && subscribedUnread == null ? "Unread Count Not Yet Available" : undefined}
              >
                <Newspaper />
                <span>Subscribed</span>
                {showSubscribedUnreadCount && subscribedUnread != null && subscribedUnread > 0 ? (
                  <SidebarCountBadge placement="section" count={subscribedUnread} />
                ) : null}
              </SidebarMenuButton>
            </SidebarReadBulkMenuWrap>
          </SidebarMenuItem>
        ) : null}
        {visibleFeeds?.has("following") !== false ? (
          <SidebarMenuItem>
            <SidebarReadBulkMenuWrap
              publications={followingPublications}
              gatewayScopes={[{ kind: "following" }]}
              scopeName="Following"
            >
              <SidebarMenuButton
                type="button"
                role="tab"
                aria-selected={!multiColumn?.isMultiColumnActive && activeTab === "following"}
                isActive={!multiColumn?.isMultiColumnActive && activeTab === "following"}
                onPointerDown={(event) => {
                  multiColumn?.startSectionDrag(event, "reader:following", "Following");
                }}
                onClick={() => {
                  if (multiColumn?.wasJustDragging()) return;
                  multiColumn?.exitMultiColumn();
                  onTabChange("following");
                }}
                title={showFollowingUnreadCount && followingUnread == null ? "Unread Count Not Yet Available" : undefined}
              >
                <Users />
                <span>Following</span>
                {showFollowingUnreadCount && followingUnread != null && followingUnread > 0 ? (
                  <SidebarCountBadge placement="section" count={followingUnread} />
                ) : null}
              </SidebarMenuButton>
            </SidebarReadBulkMenuWrap>
          </SidebarMenuItem>
        ) : null}
        {topics && (topics.items ?? articleTopics).map(({ id, label, icon: Icon }) => (
          <SidebarMenuItem key={id}>
            <SidebarMenuButton
              type="button"
              role="tab"
              tooltip={label}
              aria-selected={topics.active === id}
              isActive={topics.active === id}
              onClick={() => topics.open(id)}
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}
