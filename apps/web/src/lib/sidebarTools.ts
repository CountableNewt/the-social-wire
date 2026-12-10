import { CalendarDays, ChartNoAxesCombined, FilePenLine, Radio, UsersRound, Video } from "lucide-react";
import { brandAccountsEnabled } from "@/lib/brandAccountsEnabled";
import { isPostSchedulingEnabled } from "@/lib/postScheduling";
import { livestreamEnabled } from "@/lib/toolsEnabled";

const sidebarTools = [
  { id: "articles", title: "Articles", href: "/articles", icon: FilePenLine },
  { id: "livePost", title: "Live Post", href: "/live-post", icon: Radio },
  { id: "livestream", title: "Livestream", href: "/livestream", icon: Video, enabled: livestreamEnabled },
  { id: "delegatedAccounts", title: "Delegated Accounts", href: "/brand-accounts", icon: UsersRound, enabled: brandAccountsEnabled },
  { id: "contentCalendar", title: "Content Calendar", href: "/content-calendar", icon: CalendarDays, enabled: isPostSchedulingEnabled },
  { id: "analytics", title: "Analytics", href: "/analytics", icon: ChartNoAxesCombined },
] as const;

export type SidebarToolID = (typeof sidebarTools)[number]["id"];

export function availableSidebarTools() {
  return sidebarTools.filter(tool => !("enabled" in tool) || tool.enabled());
}
