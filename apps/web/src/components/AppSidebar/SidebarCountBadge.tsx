import { cn } from "@/lib/utils";

export function readLaterSavedCountLabel(count: number): string {
  return count === 1 ? "1 saved link" : `${count} saved links`;
}

export function SidebarCountBadge({ count, kind = "unread", placement = "menu" }: {
  count: number;
  kind?: "unread" | "saved" | "total";
  placement?: "menu" | "section" | "publication";
}) {
  // Keep publication row spacing stable as the last unread item is cleared.
  const hidden = count <= 0 && kind !== "total";
  if (hidden && placement !== "publication") return null;
  const label = kind === "saved" ? readLaterSavedCountLabel(count) : kind === "unread" ? `${count} unread` : undefined;

  const Element = placement === "section" ? "span" : "div";
  return (
    <Element
      data-slot="sidebar-menu-badge"
      data-sidebar="menu-badge"
      aria-hidden={hidden || undefined}
      aria-label={hidden ? undefined : label}
      className={cn(
        "pointer-events-none flex h-5 min-w-5 items-center justify-center rounded-lg border border-(--purple-border) bg-primary/10 px-1 text-xs font-bold text-[var(--purple-foreground)] tabular-nums select-none",
        placement === "section" ? "ml-auto inline-flex" : "absolute right-1 group-data-[collapsible=icon]:hidden peer-hover/menu-button:text-sidebar-accent-foreground peer-data-active/menu-button:bg-primary peer-data-active/menu-button:text-primary-foreground",
        placement === "menu" && "top-[5px] peer-data-[size=lg]/menu-button:top-2.5",
        placement === "publication" && "top-1/2 -translate-y-1/2",
        hidden && "opacity-0",
      )}
    >
      {hidden ? 0 : count}
    </Element>
  );
}
