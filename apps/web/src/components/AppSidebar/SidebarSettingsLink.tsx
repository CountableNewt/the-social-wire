import { Settings } from "lucide-react";
import Link from "next/link";

import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";

export function SidebarSettingsLink({ pathname }: { pathname: string }) {
  const { setOpenMobile } = useSidebar();
  const active = pathname === "/me/settings";
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip="Settings"
        isActive={active}
        aria-current={active ? "page" : undefined}
        render={<Link href="/me/settings" prefetch={false} onClick={() => setOpenMobile(false)} />}
      >
        <Settings aria-hidden="true" />
        <span>Settings</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
