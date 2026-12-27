"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Columns3, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMultiColumnLayout } from "@/contexts/MultiColumnLayoutContext";
import {
  activePaneForColumn,
  canDropOnColumn,
  canInsertColumnAt,
  clampColumnWidth,
  smartLayoutName,
} from "@/lib/multiColumn/operations";
import { getSectionDefinition } from "@/lib/multiColumn/sections";
import {
  DEFAULT_COLUMN_WIDTH,
  MAX_COLUMNS,
  WIDE_COLUMN_THRESHOLD,
  type MultiColumnColumn,
} from "@/lib/multiColumn/types";
import { handleMultiColumnHorizontalWheel } from "@/lib/multiColumn/horizontalScroll";
import { cn } from "@/lib/utils";
import { MultiColumnBetweenDropZone } from "./MultiColumnBetweenDropZone";
import { MultiColumnColumnDropOverlay } from "./MultiColumnColumnDropOverlay";
import { MultiColumnEndSkeleton } from "./MultiColumnEndSkeleton";
import { MultiColumnHeader } from "./MultiColumnHeader";
import { MultiColumnPaneContent } from "./MultiColumnPaneContent";

/**
 * Multi-column workspace with unconstrained horizontally scrollable columns (max 10),
 * container-query responsive right companion columns, and Option 1 mobile handoff (< 768px)
 * that suspends multi-column to a single focused pane without mutating desktop widths.
 */
export function MultiColumnWorkspace() {
  const {
    columns,
    focusedColumnId,
    activeSavedLayout,
    dirty,
    dragSession,
    statusMessage,
    selectTab,
    closePane,
    setPaneAccount,
    setPaneSubTarget,
    setColumnWidth,
    setFocusedColumn,
    startPaneDrag,
    saveCurrentLayout,
    updateActiveSavedLayout,
    exitMultiColumn,
    clearStatusMessage,
  } = useMultiColumnLayout();

  const isMobile = useIsMobile();
  const viewportRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState<number>(0);
  const [resizingState, setResizingState] = useState<{
    columnId: string;
    width: number;
  } | null>(null);
  const [inlineSaving, setInlineSaving] = useState(false);
  const [saveName, setSaveName] = useState("");

  const hasColumns = columns.length > 0;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      if (next > 0) setStageWidth(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isMobile, hasColumns]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      handleMultiColumnHorizontalWheel(el, event);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [isMobile, hasColumns]);

  if (columns.length === 0) return null;

  const focusedColumn =
    columns.find((col) => col.id === focusedColumnId) ?? columns[0];

  function startColumnResize(
    event: React.PointerEvent,
    column: MultiColumnColumn,
  ) {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = column.width;
    let latestWidth = startWidth;
    setResizingState({ columnId: column.id, width: startWidth });

    const onMove = (moveEvent: PointerEvent) => {
      latestWidth = clampColumnWidth(startWidth + (moveEvent.clientX - startX));
      setResizingState({ columnId: column.id, width: latestWidth });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setResizingState(null);
      setColumnWidth(column.id, latestWidth);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function submitInlineSave() {
    saveCurrentLayout(saveName);
    setSaveName("");
    setInlineSaving(false);
  }

  // Option 1: Below 768px, non-destructively suspend multi-column into 1 focused pane + top column pills.
  if (isMobile) {
    const activePane = activePaneForColumn(focusedColumn);
    return (
      <div
        data-multicolumn-workspace="mobile-handoff"
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden p-2"
      >
        <div
          role="tablist"
          aria-label="Open Layout Columns"
          className="flex shrink-0 items-center gap-1.5 overflow-x-auto rounded-xl border border-border/70 bg-card px-2 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <Columns3
            className="size-3.5 shrink-0 text-primary"
            aria-hidden="true"
          />
          {columns.map((col) => {
            const pane = activePaneForColumn(col);
            if (!pane) return null;
            const def = getSectionDefinition(pane.section);
            const selected = col.id === focusedColumn.id;
            return (
              <button
                key={col.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={cn(
                  "shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  selected
                    ? "border-primary bg-primary/15 text-foreground font-semibold"
                    : "border-border/70 bg-muted/50 text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setFocusedColumn(col.id)}
              >
                {def.label}
                {col.tabs.length > 1 ? ` +${col.tabs.length - 1}` : ""}
              </button>
            );
          })}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="ml-auto shrink-0"
            aria-label="Exit Multi-Column Layout"
            onClick={exitMultiColumn}
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>

        <section
          aria-label={
            activePane
              ? `${getSectionDefinition(activePane.section).label} Column`
              : "Focused Column"
          }
          className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card"
        >
          <MultiColumnHeader
            column={focusedColumn}
            isMobileHandoff
            onSelectTab={(paneId) => selectTab(focusedColumn.id, paneId)}
            onClosePane={closePane}
            onChangeAccount={setPaneAccount}
            onToggleWide={(width) => setColumnWidth(focusedColumn.id, width)}
            onStartPaneDrag={startPaneDrag}
          />
          {activePane ? (
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <MultiColumnPaneContent
                pane={activePane}
                onChangeAccount={(scope) => setPaneAccount(activePane.id, scope)}
                onChangeTarget={(target) =>
                  setPaneSubTarget(activePane.id, target)
                }
              />
            </div>
          ) : null}
        </section>
      </div>
    );
  }

  return (
    <div
      data-multicolumn-workspace="desktop"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden p-2 md:p-3"
    >
      {/* Slim contextual bar for layout title, column count cap (10 max), and Save/Update */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-card/90 px-3 py-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <Columns3 className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="truncate font-semibold text-foreground">
            {activeSavedLayout ? activeSavedLayout.name : "Unsaved Layout"}
          </span>
          {dirty ? (
            <span className="text-[11px] text-muted-foreground">· Edited</span>
          ) : null}
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 text-[11px] font-medium",
              columns.length >= MAX_COLUMNS
                ? "border-amber-500/45 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : "border-border/70 bg-muted/60 text-muted-foreground",
            )}
          >
            {columns.length} / {MAX_COLUMNS} Columns
          </span>
        </div>

        {statusMessage ? (
          <div
            role="status"
            className="flex items-center gap-1.5 rounded-full bg-primary/12 px-2.5 py-0.5 text-[11px] font-medium text-foreground"
          >
            <span>{statusMessage}</span>
            <button
              type="button"
              aria-label="Dismiss Notice"
              className="text-muted-foreground hover:text-foreground"
              onClick={clearStatusMessage}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        <div className="ml-auto flex items-center gap-1.5">
          {inlineSaving ? (
            <div className="flex items-center gap-1.5">
              <Input
                aria-label="New Layout Name"
                value={saveName}
                onChange={(event) => setSaveName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    submitInlineSave();
                  } else if (event.key === "Escape") {
                    setInlineSaving(false);
                  }
                }}
                placeholder={smartLayoutName(columns)}
                className="h-7 w-44 text-xs"
                autoFocus
              />
              <Button
                type="button"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={submitInlineSave}
              >
                Save
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => setInlineSaving(false)}
              >
                Cancel
              </Button>
            </div>
          ) : (
            <>
              {!activeSavedLayout ? (
                <Button
                  type="button"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    setSaveName("");
                    setInlineSaving(true);
                  }}
                >
                  Save Layout
                </Button>
              ) : dirty ? (
                <Button
                  type="button"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={updateActiveSavedLayout}
                >
                  Update Saved
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={exitMultiColumn}
              >
                Single View
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Unconstrained horizontally scrolling columns strip */}
      <div
        ref={viewportRef}
        data-multicolumn-scroll="true"
        className="flex min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden pb-1"
      >
        {dragSession && canInsertColumnAt(columns, dragSession.payload, 0) ? (
          <MultiColumnBetweenDropZone
            index={0}
            leading
            active={
              dragSession.hoverTarget?.kind === "between" &&
              dragSession.hoverTarget.index === 0
            }
          />
        ) : null}

        {columns.map((column, columnIndex) => {
          const activePane = activePaneForColumn(column);
          if (!activePane) return null;
          const activeDef = getSectionDefinition(activePane.section);
          const isResizing = resizingState?.columnId === column.id;
          const rawWidth = isResizing ? resizingState.width : column.width;
          // Non-destructively clamp a wide column to the visible stage on narrow desktop windows.
          const effectiveWidth =
            stageWidth > 0 ? Math.min(rawWidth, stageWidth) : rawWidth;
          const isFocused = column.id === focusedColumn.id;
          const canStackOnColumn =
            !!dragSession &&
            canDropOnColumn(columns, dragSession.payload, column.id);
          const isColumnHovered =
            dragSession?.hoverTarget?.kind === "column" &&
            dragSession.hoverTarget.columnId === column.id;
          const nextInsertIndex = columnIndex + 1;
          const hasNextColumn = columnIndex < columns.length - 1;
          const showBetweenZone =
            hasNextColumn &&
            !!dragSession &&
            canInsertColumnAt(columns, dragSession.payload, nextInsertIndex);

          return (
            <Fragment key={column.id}>
              <section
                data-multicolumn-column-id={column.id}
                data-column-width={rawWidth}
                aria-label={`${activeDef.label} Column`}
                style={{ width: `${effectiveWidth}px` }}
                onPointerDown={() => {
                  if (focusedColumnId !== column.id) {
                    setFocusedColumn(column.id);
                  }
                }}
                className={cn(
                  "@container relative flex h-full shrink-0 flex-col overflow-hidden rounded-2xl border bg-card transition-colors",
                  isFocused
                    ? "border-primary/50 shadow-sm"
                    : "border-border/75",
                )}
              >
                <MultiColumnHeader
                  column={column}
                  onSelectTab={(paneId) => selectTab(column.id, paneId)}
                  onClosePane={closePane}
                  onChangeAccount={setPaneAccount}
                  onToggleWide={(width) => setColumnWidth(column.id, width)}
                  onStartPaneDrag={startPaneDrag}
                />

                <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                  <MultiColumnPaneContent
                    pane={activePane}
                    onChangeAccount={(scope) =>
                      setPaneAccount(activePane.id, scope)
                    }
                    onChangeTarget={(target) =>
                      setPaneSubTarget(activePane.id, target)
                    }
                  />
                </div>

                {isResizing ? (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute right-3 bottom-3 z-30 rounded-full bg-foreground px-2.5 py-0.5 font-mono text-[11px] font-semibold text-background shadow"
                  >
                    {rawWidth}px
                    {rawWidth >= WIDE_COLUMN_THRESHOLD && activeDef.rightPaneLabel
                      ? ` · +${activeDef.rightPaneLabel}`
                      : ""}
                  </div>
                ) : null}

                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Resize ${activeDef.label} Column`}
                  onPointerDown={(event) => startColumnResize(event, column)}
                  className={cn(
                    "absolute inset-y-0 right-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-primary/45",
                    isResizing && "bg-primary/60",
                  )}
                />

                {canStackOnColumn ? (
                  <MultiColumnColumnDropOverlay active={isColumnHovered} />
                ) : null}
              </section>

              {hasNextColumn ? (
                showBetweenZone ? (
                  <MultiColumnBetweenDropZone
                    index={nextInsertIndex}
                    active={
                      dragSession?.hoverTarget?.kind === "between" &&
                      dragSession.hoverTarget.index === nextInsertIndex
                    }
                  />
                ) : (
                  <div aria-hidden="true" className="w-2 shrink-0" />
                )
              ) : null}
            </Fragment>
          );
        })}

        {dragSession &&
        canInsertColumnAt(columns, dragSession.payload, columns.length) ? (
          <>
            <div aria-hidden="true" className="w-2 shrink-0" />
            <MultiColumnEndSkeleton
              width={
                stageWidth > 0
                  ? Math.min(DEFAULT_COLUMN_WIDTH, stageWidth)
                  : DEFAULT_COLUMN_WIDTH
              }
              active={dragSession.hoverTarget?.kind === "end"}
              label={dragSession.payload.label}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}
