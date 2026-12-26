import { CalendarDays, ChartNoAxesCombined, FilePenLine, Radio, UsersRound, Video } from "lucide-react";

const sidebarTools = [
  { id: "articles", title: "Articles", href: "/articles", icon: FilePenLine },
  { id: "livePost", title: "Live Post", href: "/live-post", icon: Radio },
  { id: "livestream", title: "Livestream", href: "/livestream", icon: Video },
  { id: "delegatedAccounts", title: "Delegated Accounts", href: "/brand-accounts", icon: UsersRound },
  { id: "contentCalendar", title: "Content Calendar", href: "/content-calendar", icon: CalendarDays },
  { id: "analytics", title: "Analytics", href: "/analytics", icon: ChartNoAxesCombined },
] as const;

export type SidebarToolID = (typeof sidebarTools)[number]["id"];

export function availableSidebarTools() {
  return [...sidebarTools];
}
