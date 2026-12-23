"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { FloatingChromeSurface } from "@/components/shared/FloatingChromeSurface";
import { appChromeMarginClassName } from "@/components/shared/appChromeStyles";
import { cn } from "@/lib/utils";
import { attachFeedHeaderScrollOverlay } from "./feedHeaderScrollOverlay";

type FeedHeaderProps = {
  title: ReactNode;
  subtitle?: ReactNode;
  mobileStatus?: ReactNode;
  children?: ReactNode;
  className?: string;
  leading?: ReactNode;
  desktopSidebarToggle?: boolean;
};

export function FeedHeader({
  title,
  subtitle,
  mobileStatus,
  children,
  className,
  leading,
  desktopSidebarToggle = false,
}: FeedHeaderProps) {
  const header = useRef<HTMLElement>(null);
  const overlay = useRef<{ pane: Element | null; detach: (() => void) | undefined } | undefined>(undefined);
  // Keep geometry through state updates; reattach only when navigation replaces the pane.
  useLayoutEffect(() => {
    const node = header.current;
    if (!node || overlay.current?.pane === node.nextElementSibling) return;
    overlay.current?.detach?.();
    overlay.current = { pane: node.nextElementSibling, detach: attachFeedHeaderScrollOverlay(node) };
  });
  useLayoutEffect(() => () => { overlay.current?.detach?.(); overlay.current = undefined; }, []);
  const { isMobile, open, openMobile } = useSidebar();
  return (
    <FloatingChromeSurface
      as="header"
      data-slot="feed-header"
      ref={header}
      className={cn(
        appChromeMarginClassName,
        "relative z-20 flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1 sm:flex-nowrap sm:gap-2 sm:px-3 md:px-4",
        className,
      )}
    >
      {leading}
      <SidebarTrigger aria-expanded={isMobile ? openMobile : open} className={cn("h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 -ml-0.5 rounded-md border-0 bg-transparent shadow-none hover:bg-muted/50 aria-expanded:bg-muted/50 sm:h-8 sm:w-8 sm:min-h-0 sm:min-w-0 sm:-ml-1", !desktopSidebarToggle && "md:hidden")} />
      <div className="flex min-w-24 flex-1 items-center gap-2 sm:min-w-0">
        <div className="mr-auto min-w-0 px-1 sm:px-0">
          <h1 className="truncate text-base leading-tight font-bold text-foreground">{title}</h1>
          {subtitle ? (
            <p className="truncate text-[11px] leading-tight text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {children ? (
        <div data-slot="feed-header-actions" className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1 sm:shrink-0 sm:flex-nowrap sm:gap-2">
          {children}
        </div>
      ) : null}
      {mobileStatus ? <div className="w-full px-1 pb-1 text-[11px] text-muted-foreground sm:hidden">{mobileStatus}</div> : null}
    </FloatingChromeSurface>
  );
}
