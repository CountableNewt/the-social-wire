import type { FeedDisplayPreferences } from "@/lib/feedPreferences";
import { availableSidebarTools } from "@/lib/sidebarTools";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";

type Props = {
  pathname: string;
  onNavigate: (href: string) => void;
  preferences: Pick<FeedDisplayPreferences, "showToolsSection" | "hiddenTools">;
};

export function SidebarToolsSection({ pathname, onNavigate, preferences }: Props) {
  if (!preferences.showToolsSection) return null;
  const tools = availableSidebarTools().filter(tool => !preferences.hiddenTools.includes(tool.id));
  if (!tools.length) return null;
  return <SidebarGroup className="pb-1 pt-1">
    <SidebarGroupLabel>Tools</SidebarGroupLabel>
    <SidebarMenu className="gap-0.5" aria-label="Tools">
      {tools.map(({ title, href, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return <SidebarMenuItem key={href}><SidebarMenuButton type="button" tooltip={title} isActive={active} aria-current={active ? "page" : undefined} onClick={() => onNavigate(href)}><Icon aria-hidden="true" /><span>{title}</span></SidebarMenuButton></SidebarMenuItem>;
      })}
    </SidebarMenu>
  </SidebarGroup>;
}
