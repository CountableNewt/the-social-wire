"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import {
  canDropOnColumn,
  canInsertColumnAt,
  cloneColumns,
  createColumnWithPane,
  createMultiColumnId,
  createPane,
  dropPaneAtColumnIndex,
  dropPaneIntoColumns,
  isMultiColumnConfiguration,
  removePaneFromColumns,
  selectTabInColumn,
  setColumnWidth as updateColumnWidth,
  setPaneAccountScope,
  setPaneTarget,
  smartLayoutName,
} from "@/lib/multiColumn/operations";
import { getSectionDefinition, sectionIdFromRoute } from "@/lib/multiColumn/sections";
import { loadSavedLayouts, saveSavedLayouts } from "@/lib/multiColumn/storage";
import {
  DEFAULT_COLUMN_WIDTH,
  type DropZone,
  type MultiColumnColumn,
  type MultiColumnDragPayload,
  type MultiColumnDragSession,
  type MultiColumnDropTarget,
  type MultiColumnSectionId,
  type PaneAccountScope,
  type SavedColumnLayout,
} from "@/lib/multiColumn/types";

const DRAG_ACTIVATION_PX = 6;
const COLUMN_SEAM_HIT_PX = 20;

export interface MultiColumnLayoutContextValue {
  savedLayouts: SavedColumnLayout[];
  activeSavedLayoutId: string | null;
  activeSavedLayout: SavedColumnLayout | null;
  dirty: boolean;
  columns: MultiColumnColumn[];
  focusedColumnId: string | null;
  isMultiColumnActive: boolean;
  dragSession: MultiColumnDragSession | null;
  statusMessage: string | null;
  /** True right after a pointer drag completes so click handlers can suppress navigation. */
  wasJustDragging: () => boolean;
  startSectionDrag: (
    event: ReactPointerEvent,
    section: MultiColumnSectionId,
    label?: string,
  ) => void;
  startPaneDrag: (
    event: ReactPointerEvent,
    paneId: string,
    section: MultiColumnSectionId,
    accountScope: PaneAccountScope,
    label?: string,
  ) => void;
  openSavedLayout: (layoutId: string) => void;
  saveCurrentLayout: (name?: string) => SavedColumnLayout | null;
  updateActiveSavedLayout: () => void;
  deleteSavedLayout: (layoutId: string) => void;
  exitMultiColumn: () => void;
  selectTab: (columnId: string, paneId: string) => void;
  closePane: (paneId: string) => void;
  setPaneAccount: (paneId: string, scope: PaneAccountScope) => void;
  setPaneSubTarget: (paneId: string, target: string | undefined) => void;
  setColumnWidth: (columnId: string, width: number) => void;
  setFocusedColumn: (columnId: string) => void;
  clearStatusMessage: () => void;
}

const MultiColumnLayoutContext =
  createContext<MultiColumnLayoutContextValue | null>(null);

function hitTestDropZone(
  clientX: number,
  clientY: number,
  columns: readonly MultiColumnColumn[],
  payload: MultiColumnDragPayload,
): MultiColumnDropTarget | null {
  if (typeof document === "undefined") return null;

  // Multi-column desktop workspace: full-column targets, between-column seams, and full end skeleton.
  const scrollContainer = document.querySelector<HTMLElement>(
    '[data-multicolumn-scroll="true"]',
  );
  if (scrollContainer) {
    const scrollRect = scrollContainer.getBoundingClientRect();
    if (
      clientX < scrollRect.left ||
      clientX > scrollRect.right ||
      clientY < scrollRect.top ||
      clientY > scrollRect.bottom
    ) {
      return null;
    }

    const colEls = Array.from(
      scrollContainer.querySelectorAll<HTMLElement>("[data-multicolumn-column-id]"),
    );
    const colRects = colEls.map((el) => ({
      columnId: el.dataset.multicolumnColumnId ?? "",
      rect: el.getBoundingClientRect(),
    }));

    if (colRects.length > 0) {
      const endIndex = columns.length;
      const lastRect = colRects[colRects.length - 1].rect;
      const endEl = scrollContainer.querySelector<HTMLElement>(
        '[data-multicolumn-end-drop="true"]',
      );
      const endRect = endEl?.getBoundingClientRect();

      // 1. End drop zone: anywhere past the last column (or right edge of last column / over skeleton)
      const overEndArea =
        (endRect &&
          endRect.width > 0 &&
          clientX >= endRect.left &&
          clientX <= endRect.right) ||
        clientX >= lastRect.right - COLUMN_SEAM_HIT_PX;
      if (overEndArea && canInsertColumnAt(columns, payload, endIndex)) {
        return { kind: "end" };
      }

      // 2. Leading edge before column 0
      const firstRect = colRects[0].rect;
      if (
        firstRect.left >= scrollRect.left - COLUMN_SEAM_HIT_PX &&
        clientX <= firstRect.left + COLUMN_SEAM_HIT_PX &&
        canInsertColumnAt(columns, payload, 0)
      ) {
        return { kind: "between", index: 0 };
      }

      // 3. Seams between adjacent columns
      for (let i = 1; i < colRects.length; i += 1) {
        const prevRect = colRects[i - 1].rect;
        const nextRect = colRects[i].rect;
        if (
          clientX >= prevRect.right - COLUMN_SEAM_HIT_PX &&
          clientX <= nextRect.left + COLUMN_SEAM_HIT_PX &&
          canInsertColumnAt(columns, payload, i)
        ) {
          return { kind: "between", index: i };
        }
      }

      // 4. Full-column drop target ("Stack as Tab")
      for (const { columnId, rect } of colRects) {
        if (
          columnId &&
          rect.width > 0 &&
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom &&
          canDropOnColumn(columns, payload, columnId)
        ) {
          return { kind: "column", columnId };
        }
      }
    }

    return null;
  }

  // Solo single-view promotion target (SidebarInset)
  const soloEl = document.querySelector<HTMLElement>(
    '[data-multicolumn-drop-id="solo"]',
  );
  if (soloEl) {
    const rect = soloEl.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom &&
      rect.width > 0
    ) {
      const ratio = (clientX - rect.left) / rect.width;
      const zone: DropZone =
        ratio < 0.31 ? "left" : ratio > 0.69 ? "right" : "middle";
      return { kind: "solo", zone };
    }
  }

  return null;
}

export function MultiColumnLayoutProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const viewerDid = session?.did ?? "";
  const pathname = usePathname();

  const [savedLayoutsState, setSavedLayoutsState] = useState<{
    viewerDid: string;
    layouts: SavedColumnLayout[];
  }>({ viewerDid: "", layouts: [] });

  useEffect(() => {
    if (!viewerDid) return;
    queueMicrotask(() => {
      setSavedLayoutsState({
        viewerDid,
        layouts: loadSavedLayouts(window.localStorage, viewerDid),
      });
    });
  }, [viewerDid]);

  const savedLayouts = useMemo(
    () => (savedLayoutsState.viewerDid === viewerDid ? savedLayoutsState.layouts : []),
    [savedLayoutsState, viewerDid],
  );

  const [activeSavedLayoutId, setActiveSavedLayoutId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [columns, setColumns] = useState<MultiColumnColumn[]>([]);
  const [focusedColumnId, setFocusedColumnId] = useState<string | null>(null);
  const [dragSession, setDragSession] = useState<MultiColumnDragSession | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const justDraggedRef = useRef(false);
  const statusTimerRef = useRef<number | null>(null);
  const stateRef = useRef({
    columns,
    activeSavedLayoutId,
    pathname,
  });

  useEffect(() => {
    stateRef.current = { columns, activeSavedLayoutId, pathname };
  }, [columns, activeSavedLayoutId, pathname]);

  const showStatus = useCallback((message: string) => {
    setStatusMessage(message);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage(null);
      statusTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  const persistLayouts = useCallback(
    (next: SavedColumnLayout[]) => {
      setSavedLayoutsState({ viewerDid, layouts: next });
      if (typeof window !== "undefined" && viewerDid) {
        saveSavedLayouts(window.localStorage, viewerDid, next);
      }
    },
    [viewerDid],
  );

  const commitDrop = useCallback(
    (
      payload: MultiColumnDragPayload,
      target: MultiColumnDropTarget,
    ) => {
      const current = stateRef.current;
      let baseColumns = current.columns;

      const source =
        payload.kind === "pane"
          ? ({ kind: "existing", paneId: payload.paneId } as const)
          : ({ kind: "new", pane: createPane(payload.section) } as const);

      let result;
      if (target.kind === "solo") {
        // Promoting from normal single-page view into multi-column with zero setup!
        let resolvedTargetId: string | null = null;
        if (
          !isMultiColumnConfiguration(baseColumns) &&
          current.activeSavedLayoutId === null
        ) {
          const currentParams =
            typeof window !== "undefined"
              ? new URLSearchParams(window.location.search)
              : null;
          const currentSection = sectionIdFromRoute(
            current.pathname,
            currentParams,
          );
          const soloPane = createPane(currentSection);
          const soloColumn = createColumnWithPane(soloPane, DEFAULT_COLUMN_WIDTH);
          baseColumns = [soloColumn];
          resolvedTargetId = soloColumn.id;
        }
        result = dropPaneIntoColumns(
          baseColumns,
          source,
          resolvedTargetId,
          target.zone,
        );
      } else if (target.kind === "column") {
        result = dropPaneIntoColumns(
          baseColumns,
          source,
          target.columnId,
          "middle",
        );
      } else if (target.kind === "between") {
        result = dropPaneAtColumnIndex(baseColumns, source, target.index);
      } else {
        result = dropPaneAtColumnIndex(baseColumns, source, baseColumns.length);
      }

      if (result.rejectedReason === "max-columns") {
        showStatus("Maximum of 10 columns reached. Drop over a column to stack as a tab.");
        return;
      }
      if (result.rejectedReason === "noop") {
        return;
      }

      setColumns(result.columns);
      setFocusedColumnId(result.focusedColumnId);
      if (current.activeSavedLayoutId !== null) {
        setDirty(true);
      }
    },
    [showStatus],
  );

  const beginPointerDrag = useCallback(
    (event: ReactPointerEvent, payload: MultiColumnDragPayload) => {
      if (event.button !== 0 || event.pointerType === "touch") return;
      const startX = event.clientX;
      const startY = event.clientY;
      let activated = false;
      let latestHover: MultiColumnDragSession["hoverTarget"] = null;

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (!activated) {
          if (
            Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) <
            DRAG_ACTIVATION_PX
          ) {
            return;
          }
          activated = true;
        }
        moveEvent.preventDefault();
        latestHover = hitTestDropZone(
          moveEvent.clientX,
          moveEvent.clientY,
          stateRef.current.columns,
          payload,
        );
        setDragSession({
          payload,
          clientX: moveEvent.clientX,
          clientY: moveEvent.clientY,
          hoverTarget: latestHover,
        });
      };

      const finish = (applyDrop: boolean) => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerCancel);
        window.removeEventListener("keydown", onKeyDown);

        if (activated) {
          justDraggedRef.current = true;
          window.setTimeout(() => {
            justDraggedRef.current = false;
          }, 0);
          setDragSession(null);
          if (applyDrop && latestHover) {
            commitDrop(payload, latestHover);
          }
        }
      };

      const onPointerUp = () => finish(true);
      const onPointerCancel = () => finish(false);
      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === "Escape") finish(false);
      };

      window.addEventListener("pointermove", onPointerMove, { passive: false });
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
      window.addEventListener("keydown", onKeyDown);
    },
    [commitDrop],
  );

  const startSectionDrag = useCallback(
    (
      event: ReactPointerEvent,
      section: MultiColumnSectionId,
      label?: string,
    ) => {
      beginPointerDrag(event, {
        kind: "section",
        section,
        label: label || getSectionDefinition(section).label,
      });
    },
    [beginPointerDrag],
  );

  const startPaneDrag = useCallback(
    (
      event: ReactPointerEvent,
      paneId: string,
      section: MultiColumnSectionId,
      accountScope: PaneAccountScope,
      label?: string,
    ) => {
      beginPointerDrag(event, {
        kind: "pane",
        paneId,
        section,
        accountScope,
        label: label || getSectionDefinition(section).label,
      });
    },
    [beginPointerDrag],
  );

  const exitMultiColumn = useCallback(() => {
    setColumns([]);
    setActiveSavedLayoutId(null);
    setFocusedColumnId(null);
    setDirty(false);
  }, []);

  const openSavedLayout = useCallback(
    (layoutId: string) => {
      const target = savedLayouts.find((layout) => layout.id === layoutId);
      if (!target) return;
      const cloned = cloneColumns(target.columns);
      setColumns(cloned);
      setActiveSavedLayoutId(target.id);
      setFocusedColumnId(cloned[0]?.id ?? null);
      setDirty(false);
    },
    [savedLayouts],
  );

  const saveCurrentLayout = useCallback(
    (rawName?: string): SavedColumnLayout | null => {
      if (columns.length === 0) return null;
      const name = rawName?.trim() || smartLayoutName(columns);
      const created: SavedColumnLayout = {
        id: createMultiColumnId("layout"),
        name,
        columns: cloneColumns(columns),
        updatedAt: Date.now(),
      };
      persistLayouts([created, ...savedLayouts]);
      setActiveSavedLayoutId(created.id);
      setDirty(false);
      showStatus(`Saved Layout "${name}".`);
      return created;
    },
    [columns, persistLayouts, savedLayouts, showStatus],
  );

  const updateActiveSavedLayout = useCallback(() => {
    if (!activeSavedLayoutId || columns.length === 0) return;
    const target = savedLayouts.find((l) => l.id === activeSavedLayoutId);
    if (!target) return;
    const updated = savedLayouts.map((layout) =>
      layout.id === activeSavedLayoutId
        ? { ...layout, columns: cloneColumns(columns), updatedAt: Date.now() }
        : layout,
    );
    persistLayouts(updated);
    setDirty(false);
    showStatus(`Updated "${target.name}".`);
  }, [activeSavedLayoutId, columns, persistLayouts, savedLayouts, showStatus]);

  const deleteSavedLayout = useCallback(
    (layoutId: string) => {
      const next = savedLayouts.filter((layout) => layout.id !== layoutId);
      persistLayouts(next);
      if (activeSavedLayoutId === layoutId) {
        setActiveSavedLayoutId(null);
        setDirty(false);
      }
    },
    [activeSavedLayoutId, persistLayouts, savedLayouts],
  );

  const selectTab = useCallback((columnId: string, paneId: string) => {
    setColumns((prev) => selectTabInColumn(prev, columnId, paneId));
    setFocusedColumnId(columnId);
  }, []);

  const closePane = useCallback(
    (paneId: string) => {
      setColumns((prev) => {
        const result = removePaneFromColumns(prev, paneId);
        // If closing drops down to 1 single-tab column in an unsaved scratchpad, cleanly return to single view.
        if (
          result.columns.length === 0 ||
          (!activeSavedLayoutId && !isMultiColumnConfiguration(result.columns))
        ) {
          setActiveSavedLayoutId(null);
          setFocusedColumnId(null);
          setDirty(false);
          return [];
        }
        setFocusedColumnId(result.focusedColumnId);
        if (activeSavedLayoutId) setDirty(true);
        return result.columns;
      });
    },
    [activeSavedLayoutId],
  );

  const setPaneAccount = useCallback(
    (paneId: string, scope: PaneAccountScope) => {
      setColumns((prev) => setPaneAccountScope(prev, paneId, scope));
      if (activeSavedLayoutId) setDirty(true);
    },
    [activeSavedLayoutId],
  );

  const setPaneSubTarget = useCallback(
    (paneId: string, target: string | undefined) => {
      setColumns((prev) => setPaneTarget(prev, paneId, target));
      if (activeSavedLayoutId) setDirty(true);
    },
    [activeSavedLayoutId],
  );

  const setColumnWidth = useCallback(
    (columnId: string, width: number) => {
      setColumns((prev) => updateColumnWidth(prev, columnId, width));
      if (activeSavedLayoutId) setDirty(true);
    },
    [activeSavedLayoutId],
  );

  const activeSavedLayout = useMemo(
    () => savedLayouts.find((layout) => layout.id === activeSavedLayoutId) ?? null,
    [activeSavedLayoutId, savedLayouts],
  );

  const isMultiColumnActive =
    columns.length > 0 &&
    (isMultiColumnConfiguration(columns) || activeSavedLayoutId !== null);

  const wasJustDragging = useCallback(() => justDraggedRef.current, []);
  const clearStatusMessage = useCallback(() => setStatusMessage(null), []);

  const value = useMemo<MultiColumnLayoutContextValue>(
    () => ({
      savedLayouts,
      activeSavedLayoutId,
      activeSavedLayout,
      dirty,
      columns,
      focusedColumnId,
      isMultiColumnActive,
      dragSession,
      statusMessage,
      wasJustDragging,
      startSectionDrag,
      startPaneDrag,
      openSavedLayout,
      saveCurrentLayout,
      updateActiveSavedLayout,
      deleteSavedLayout,
      exitMultiColumn,
      selectTab,
      closePane,
      setPaneAccount,
      setPaneSubTarget,
      setColumnWidth,
      setFocusedColumn: setFocusedColumnId,
      clearStatusMessage,
    }),
    [
      savedLayouts,
      activeSavedLayoutId,
      activeSavedLayout,
      dirty,
      columns,
      focusedColumnId,
      isMultiColumnActive,
      dragSession,
      statusMessage,
      wasJustDragging,
      startSectionDrag,
      startPaneDrag,
      openSavedLayout,
      saveCurrentLayout,
      updateActiveSavedLayout,
      deleteSavedLayout,
      exitMultiColumn,
      selectTab,
      closePane,
      setPaneAccount,
      setPaneSubTarget,
      setColumnWidth,
      clearStatusMessage,
    ],
  );

  return (
    <MultiColumnLayoutContext.Provider value={value}>
      {children}
    </MultiColumnLayoutContext.Provider>
  );
}

export function useMultiColumnLayout(): MultiColumnLayoutContextValue {
  const value = useContext(MultiColumnLayoutContext);
  if (!value) {
    throw new Error("useMultiColumnLayout must be used within MultiColumnLayoutProvider");
  }
  return value;
}

export function useMultiColumnLayoutOptional(): MultiColumnLayoutContextValue | null {
  return useContext(MultiColumnLayoutContext);
}
