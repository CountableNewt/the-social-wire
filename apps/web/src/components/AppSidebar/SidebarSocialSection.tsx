"use client";

import { SOCIAL_DESTINATIONS } from "@/lib/sidebarNavigation";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";

import { UnreadSidebarBadge } from "./UnreadSidebarBadge";
import { requestSocialHomeRefresh } from "@/lib/socialHomeRefresh";

export function SidebarSocialSection({ destinations = SOCIAL_DESTINATIONS, active, activeSection = "home", onHome, onHomeIntent, onNavigate, notificationCount = 0, messageCount = 0 }: {
  destinations?: readonly (typeof SOCIAL_DESTINATIONS)[number][];
  active: boolean;
  notificationCount?: number;
  messageCount?: number;
  activeSection?: string;
  onHome: () => void;
  onHomeIntent?: () => void;
  onNavigate?: (href: string) => void;
}) {
  return <SidebarGroup className="pb-1 pt-1">
    <SidebarGroupLabel>Social</SidebarGroupLabel>
    <SidebarMenu className="gap-0.5" aria-label="Social Navigation">
      {destinations.map(({ name, section, icon: Icon, href }) => {
        const selected = active && activeSection === section;
        return <SidebarMenuItem key={section}>
          <SidebarMenuButton type="button" aria-label={`Social ${name}`} aria-current={selected ? "page" : undefined} isActive={selected} tooltip={name} onPointerEnter={section === "home" ? onHomeIntent : undefined} onFocus={section === "home" ? onHomeIntent : undefined} onClick={() => {
            if (section === "home") { requestSocialHomeRefresh(); onHome(); }
            else onNavigate?.(href);
          }}>
            <Icon aria-hidden="true" /><span className="truncate">{name}</span>
          </SidebarMenuButton>
          {section === "notifications" ? <UnreadSidebarBadge count={notificationCount} /> : section === "messages" ? <UnreadSidebarBadge count={messageCount} /> : null}
        </SidebarMenuItem>;
      })}
    </SidebarMenu>
  </SidebarGroup>;
}
