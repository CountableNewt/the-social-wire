"use client";

import { useRef } from "react";
import { ChevronRight, GripVertical, PanelRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ColumnAccountPicker } from "./ColumnAccountPicker";
import { activePaneForColumn } from "@/lib/multiColumn/operations";
import { getSectionDefinition } from "@/lib/multiColumn/sections";
import {
  DEFAULT_COLUMN_WIDTH,
  WIDE_COLUMN_THRESHOLD,
  WIDE_COLUMN_WIDTH,
  type MultiColumnColumn,
  type MultiColumnSectionId,
  type PaneAccountScope,
} from "@/lib/multiColumn/types";
import { cn } from "@/lib/utils";
import type { PointerEvent as ReactPointerEvent } from "react";

interface MultiColumnHeaderProps {
  column: MultiColumnColumn;
  isMobileHandoff?: boolean;
  onSelectTab: (paneId: string) => void;
  onClosePane: (paneId: string) => void;
  onChangeAccount: (paneId: string, scope: PaneAccountScope) => void;
  onToggleWide: (nextWidth: number) => void;
  onStartPaneDrag: (
    event: ReactPointerEvent,
    paneId: string,
    section: MultiColumnSectionId,
    accountScope: PaneAccountScope,
    label: string,
  ) => void;
}

export function MultiColumnHeader({
  column,
  isMobileHandoff = false,
  onSelectTab,
  onClosePane,
  onChangeAccount,
  onToggleWide,
  onStartPaneDrag,
}: MultiColumnHeaderProps) {
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const activePane = activePaneForColumn(column);
  if (!activePane) return null;

  const activeDef = getSectionDefinition(activePane.section);
  const hasMultipleTabs = column.tabs.length > 1;
  const isWide = column.width >= WIDE_COLUMN_THRESHOLD;

  return (
    <div className="flex shrink-0 flex-col border-b border-border/70 bg-muted/45">
      <div
        className={cn(
          "flex h-9 items-center gap-1 px-2",
          hasMultipleTabs && "items-stretch border-b border-border/60 px-1.5",
          !isMobileHandoff && !hasMultipleTabs && "cursor-grab active:cursor-grabbing",
        )}
        onPointerDown={(event) => {
          if (isMobileHandoff || hasMultipleTabs) return;
          if ((event.target as HTMLElement).closest("button")) return;
          onStartPaneDrag(
            event,
            activePane.id,
            activePane.section,
            activePane.accountScope,
            activeDef.label,
          );
        }}
      >
        {hasMultipleTabs ? (
          <div className="flex min-w-0 flex-1 items-stretch gap-0.5">
            <div
              ref={tabsScrollRef}
              role="tablist"
              aria-label="Column Tabs"
              className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {column.tabs.map((tab) => {
                const def = getSectionDefinition(tab.section);
                const selected = tab.id === activePane.id;
                return (
                  <div
                    key={tab.id}
                    role="tab"
                    tabIndex={selected ? 0 : -1}
                    aria-selected={selected}
                    className={cn(
                      "relative -bottom-px flex h-7 shrink-0 items-center gap-1.5 rounded-t-lg border border-b-0 px-2 text-xs font-medium whitespace-nowrap transition-colors",
                      !isMobileHandoff && "cursor-grab active:cursor-grabbing",
                      selected
                        ? "border-border/80 bg-card font-semibold text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest("[data-tab-close]")) {
                        return;
                      }
                      onSelectTab(tab.id);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectTab(tab.id);
                      }
                    }}
                    onPointerDown={(event) => {
                      if (isMobileHandoff) return;
                      if ((event.target as HTMLElement).closest("[data-tab-close]")) {
                        return;
                      }
                      onStartPaneDrag(
                        event,
                        tab.id,
                        tab.section,
                        tab.accountScope,
                        def.label,
                      );
                    }}
                  >
                    <span>{def.label}</span>
                    <button
                      type="button"
                      data-tab-close="true"
                      aria-label={`Close ${def.label} Tab`}
                      className="inline-flex size-4 items-center justify-center rounded hover:bg-foreground/10"
                      onClick={(event) => {
                        event.stopPropagation();
                        onClosePane(tab.id);
                      }}
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Scroll Tabs"
              className="self-center"
              onClick={() => {
                const el = tabsScrollRef.current;
                if (!el) return;
                const atEnd = el.scrollLeft + 100 >= el.scrollWidth - el.clientWidth;
                el.scrollBy({
                  left: atEnd ? -el.scrollWidth : 100,
                  behavior: "smooth",
                });
              }}
            >
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {!isMobileHandoff ? (
              <GripVertical
                className="size-3.5 shrink-0 text-muted-foreground/70"
                aria-hidden="true"
              />
            ) : null}
            <span className="truncate text-xs font-semibold text-foreground">
              {activeDef.label}
            </span>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-0.5 self-center">
          {!isMobileHandoff && activeDef.rightPaneLabel ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={
                isWide
                  ? `Narrow Column to Hide ${activeDef.rightPaneLabel}`
                  : `Widen Column to Show ${activeDef.rightPaneLabel}`
              }
              aria-pressed={isWide}
              className={cn(isWide && "bg-primary/15 text-primary")}
              onClick={(event) => {
                event.stopPropagation();
                onToggleWide(isWide ? DEFAULT_COLUMN_WIDTH : WIDE_COLUMN_WIDTH);
              }}
            >
              <PanelRight className="size-3.5" aria-hidden="true" />
            </Button>
          ) : null}
          {!hasMultipleTabs ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Close ${activeDef.label} Column`}
              onClick={(event) => {
                event.stopPropagation();
                onClosePane(activePane.id);
              }}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>

      <div
        className={cn(
          "flex h-7 items-center justify-between gap-2 px-2.5",
          hasMultipleTabs && "bg-card",
        )}
      >
        <ColumnAccountPicker
          section={activePane.section}
          accountScope={activePane.accountScope}
          onChange={(scope) => onChangeAccount(activePane.id, scope)}
        />
        {activeDef.rightPaneLabel ? (
          <span className="hidden rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-semibold text-primary @[40rem]:inline-flex">
            +{activeDef.rightPaneLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}
