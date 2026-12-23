"use client";

import type { FeedDisplayPreferences } from "@/lib/feedPreferences";
import { availableSidebarTools } from "@/lib/sidebarTools";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useMultiColumnLayoutOptional } from "@/contexts/MultiColumnLayoutContext";
import { sectionIdFromToolId } from "@/lib/multiColumn/sections";

type Props = {
  pathname: string;
  onNavigate: (href: string) => void;
  preferences: Pick<FeedDisplayPreferences, "showToolsSection" | "hiddenTools">;
};

export function SidebarToolsSection({ pathname, onNavigate, preferences }: Props) {
  const multiColumn = useMultiColumnLayoutOptional();
  if (!preferences.showToolsSection) return null;
  const tools = availableSidebarTools().filter(tool => !preferences.hiddenTools.includes(tool.id));
  if (!tools.length) return null;
  return <SidebarGroup className="pb-1 pt-1">
    <SidebarGroupLabel>Tools</SidebarGroupLabel>
    <SidebarMenu className="gap-0.5" aria-label="Tools">
      {tools.map(({ id, title, href, icon: Icon }) => {
        const active = !multiColumn?.isMultiColumnActive && (pathname === href || pathname.startsWith(`${href}/`));
        const sectionId = sectionIdFromToolId(id);
        return <SidebarMenuItem key={href}>
          <SidebarMenuButton
            type="button"
            tooltip={title}
            isActive={active}
            aria-current={active ? "page" : undefined}
            onPointerDown={(event) => {
              if (sectionId) multiColumn?.startSectionDrag(event, sectionId, title);
            }}
            onClick={() => {
              if (multiColumn?.wasJustDragging()) return;
              multiColumn?.exitMultiColumn();
              onNavigate(href);
            }}
          >
            <Icon aria-hidden="true" /><span>{title}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>;
      })}
    </SidebarMenu>
  </SidebarGroup>;
}
