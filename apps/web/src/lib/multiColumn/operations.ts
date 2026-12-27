import { getSectionDefinition } from "./sections";
import {
  DEFAULT_COLUMN_WIDTH,
  MAX_COLUMNS,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  type DropZone,
  type MultiColumnColumn,
  type MultiColumnDragPayload,
  type MultiColumnPane,
  type MultiColumnSectionId,
  type PaneAccountScope,
} from "./types";

let idCounter = 0;

export function createMultiColumnId(prefix: "col" | "pane" | "layout"): string {
  idCounter += 1;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${idCounter}`;
}

export function clampColumnWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_COLUMN_WIDTH;
  return Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, Math.round(width)));
}

export function createPane(
  section: MultiColumnSectionId,
  accountScope?: PaneAccountScope,
  target?: string,
): MultiColumnPane {
  const def = getSectionDefinition(section);
  const resolvedScope = sanitizeAccountScope(section, accountScope ?? def.defaultAccountScope);
  return {
    id: createMultiColumnId("pane"),
    section,
    accountScope: resolvedScope,
    ...(target ? { target } : {}),
  };
}

export function sanitizeAccountScope(
  section: MultiColumnSectionId,
  scope: PaneAccountScope,
): PaneAccountScope {
  const def = getSectionDefinition(section);
  if (!def.supportsAccountScope) return "personal";
  if (scope === "all" && !def.supportsAllAccounts) return "personal";
  return scope || "personal";
}

export function createColumnWithPane(
  pane: MultiColumnPane,
  width = DEFAULT_COLUMN_WIDTH,
): MultiColumnColumn {
  return {
    id: createMultiColumnId("col"),
    width: clampColumnWidth(width),
    selectedPaneId: pane.id,
    tabs: [pane],
  };
}

export function findPaneLocation(
  columns: readonly MultiColumnColumn[],
  paneId: string,
): { columnIndex: number; tabIndex: number; column: MultiColumnColumn; pane: MultiColumnPane } | null {
  for (let columnIndex = 0; columnIndex < columns.length; columnIndex += 1) {
    const column = columns[columnIndex];
    const tabIndex = column.tabs.findIndex((tab) => tab.id === paneId);
    if (tabIndex !== -1) {
      return { columnIndex, tabIndex, column, pane: column.tabs[tabIndex] };
    }
  }
  return null;
}

export function activePaneForColumn(
  column: MultiColumnColumn,
): MultiColumnPane | undefined {
  return (
    column.tabs.find((tab) => tab.id === column.selectedPaneId) ?? column.tabs[0]
  );
}

export interface DropResult {
  columns: MultiColumnColumn[];
  focusedColumnId: string | null;
  rejectedReason?: "max-columns" | "noop";
}

/**
 * Pure 3-zone column-only drop reducer:
 * - `left` / `right`: inserts a new column before/after target (capped at MAX_COLUMNS = 10)
 * - `middle`: stacks the pane into the target column's scrolling tab strip
 */
export function dropPaneIntoColumns(
  columns: readonly MultiColumnColumn[],
  source:
    | { kind: "new"; pane: MultiColumnPane }
    | { kind: "existing"; paneId: string },
  targetColumnId: string | null,
  zone: DropZone,
): DropResult {
  const nextColumns: MultiColumnColumn[] = columns.map((col) => ({
    ...col,
    tabs: [...col.tabs],
  }));

  if (source.kind === "existing") {
    const found = findPaneLocation(nextColumns, source.paneId);
    if (!found) {
      return {
        columns: nextColumns,
        focusedColumnId: nextColumns[0]?.id ?? null,
        rejectedReason: "noop",
      };
    }

    // Dropping a lone-tab column onto itself, or stacking a tab onto its own column, is a no-op
    if (
      found.column.id === targetColumnId &&
      (found.column.tabs.length === 1 || zone === "middle")
    ) {
      return {
        columns: nextColumns,
        focusedColumnId: found.column.id,
        rejectedReason: "noop",
      };
    }

    // Creating a new column by dragging a tab out of a multi-tab column increases column count
    const addsNewColumn = zone !== "middle" && found.column.tabs.length > 1;
    if (addsNewColumn && nextColumns.length >= MAX_COLUMNS) {
      return {
        columns: nextColumns,
        focusedColumnId: found.column.id,
        rejectedReason: "max-columns",
      };
    }

    // Remove pane from source column
    const [movedPane] = found.column.tabs.splice(found.tabIndex, 1);
    if (found.column.tabs.length === 0) {
      nextColumns.splice(found.columnIndex, 1);
    } else if (found.column.selectedPaneId === movedPane.id) {
      found.column.selectedPaneId =
        found.column.tabs[Math.min(found.tabIndex, found.column.tabs.length - 1)].id;
    }

    return insertPane(nextColumns, movedPane, targetColumnId, zone);
  }

  // Brand-new pane dragged from sidebar
  if (zone !== "middle" && nextColumns.length >= MAX_COLUMNS) {
    return {
      columns: nextColumns,
      focusedColumnId: nextColumns[nextColumns.length - 1]?.id ?? null,
      rejectedReason: "max-columns",
    };
  }

  return insertPane(nextColumns, source.pane, targetColumnId, zone);
}

function insertPane(
  columns: MultiColumnColumn[],
  pane: MultiColumnPane,
  targetColumnId: string | null,
  zone: DropZone,
): DropResult {
  const targetIndex = targetColumnId
    ? columns.findIndex((col) => col.id === targetColumnId)
    : -1;

  if (zone === "middle" && targetIndex !== -1) {
    const target = columns[targetIndex];
    target.tabs.push(pane);
    target.selectedPaneId = pane.id;
    return { columns, focusedColumnId: target.id };
  }

  const newColumn = createColumnWithPane(pane);
  const insertAt =
    targetIndex === -1
      ? columns.length
      : zone === "left"
        ? targetIndex
        : targetIndex + 1;
  columns.splice(insertAt, 0, newColumn);
  return { columns, focusedColumnId: newColumn.id };
}

/**
 * Whether dropping `payload` onto `columnId` (stacking as a tab) is a meaningful action.
 */
export function canDropOnColumn(
  columns: readonly MultiColumnColumn[],
  payload: MultiColumnDragPayload,
  columnId: string,
): boolean {
  if (payload.kind !== "pane") return true;
  const found = findPaneLocation(columns, payload.paneId);
  return !found || found.column.id !== columnId;
}

/**
 * Whether inserting a new column (or reordering an existing pane into its own column)
 * at `insertIndex` (0 = before first, 1..n-1 = between columns, n = end) is allowed.
 */
export function canInsertColumnAt(
  columns: readonly MultiColumnColumn[],
  payload: MultiColumnDragPayload,
  insertIndex: number,
): boolean {
  if (payload.kind === "section") {
    return columns.length < MAX_COLUMNS;
  }
  const found = findPaneLocation(columns, payload.paneId);
  if (!found) return false;
  if (found.column.tabs.length === 1) {
    return (
      insertIndex !== found.columnIndex &&
      insertIndex !== found.columnIndex + 1
    );
  }
  return columns.length < MAX_COLUMNS;
}

/**
 * Inserts a new pane or moves an existing pane as its own column at `insertIndex`
 * (0 = before first column, 1..columns.length-1 = between columns, columns.length = end).
 */
export function dropPaneAtColumnIndex(
  columns: readonly MultiColumnColumn[],
  source:
    | { kind: "new"; pane: MultiColumnPane }
    | { kind: "existing"; paneId: string },
  insertIndex: number,
): DropResult {
  const nextColumns: MultiColumnColumn[] = columns.map((col) => ({
    ...col,
    tabs: [...col.tabs],
  }));
  const clampedIndex = Math.max(0, Math.min(nextColumns.length, insertIndex));

  if (source.kind === "existing") {
    const found = findPaneLocation(nextColumns, source.paneId);
    if (!found) {
      return {
        columns: nextColumns,
        focusedColumnId: nextColumns[0]?.id ?? null,
        rejectedReason: "noop",
      };
    }

    const isLoneTab = found.column.tabs.length === 1;
    if (
      isLoneTab &&
      (clampedIndex === found.columnIndex ||
        clampedIndex === found.columnIndex + 1)
    ) {
      return {
        columns: nextColumns,
        focusedColumnId: found.column.id,
        rejectedReason: "noop",
      };
    }

    if (!isLoneTab && nextColumns.length >= MAX_COLUMNS) {
      return {
        columns: nextColumns,
        focusedColumnId: found.column.id,
        rejectedReason: "max-columns",
      };
    }

    const [movedPane] = found.column.tabs.splice(found.tabIndex, 1);
    let adjustedIndex = clampedIndex;

    if (isLoneTab) {
      nextColumns.splice(found.columnIndex, 1);
      if (found.columnIndex < adjustedIndex) {
        adjustedIndex -= 1;
      }
      const movedColumn: MultiColumnColumn = {
        ...found.column,
        selectedPaneId: movedPane.id,
        tabs: [movedPane],
      };
      nextColumns.splice(adjustedIndex, 0, movedColumn);
      return { columns: nextColumns, focusedColumnId: movedColumn.id };
    }

    if (found.column.selectedPaneId === movedPane.id) {
      found.column.selectedPaneId =
        found.column.tabs[
          Math.min(found.tabIndex, found.column.tabs.length - 1)
        ].id;
    }
    const newColumn = createColumnWithPane(movedPane);
    nextColumns.splice(adjustedIndex, 0, newColumn);
    return { columns: nextColumns, focusedColumnId: newColumn.id };
  }

  if (nextColumns.length >= MAX_COLUMNS) {
    return {
      columns: nextColumns,
      focusedColumnId: nextColumns[nextColumns.length - 1]?.id ?? null,
      rejectedReason: "max-columns",
    };
  }

  const newColumn = createColumnWithPane(source.pane);
  nextColumns.splice(clampedIndex, 0, newColumn);
  return { columns: nextColumns, focusedColumnId: newColumn.id };
}

export function removePaneFromColumns(
  columns: readonly MultiColumnColumn[],
  paneId: string,
): { columns: MultiColumnColumn[]; focusedColumnId: string | null } {
  const nextColumns: MultiColumnColumn[] = [];
  let nextFocused: string | null = null;

  for (const col of columns) {
    const idx = col.tabs.findIndex((tab) => tab.id === paneId);
    if (idx === -1) {
      nextColumns.push(col);
      continue;
    }
    const remainingTabs = col.tabs.filter((tab) => tab.id !== paneId);
    if (remainingTabs.length > 0) {
      const nextSelected =
        col.selectedPaneId === paneId
          ? remainingTabs[Math.min(idx, remainingTabs.length - 1)].id
          : col.selectedPaneId;
      const updatedCol: MultiColumnColumn = {
        ...col,
        selectedPaneId: nextSelected,
        tabs: remainingTabs,
      };
      nextColumns.push(updatedCol);
      nextFocused = updatedCol.id;
    }
  }

  if (!nextFocused && nextColumns.length > 0) {
    nextFocused = nextColumns[0].id;
  }

  return { columns: nextColumns, focusedColumnId: nextFocused };
}

export function selectTabInColumn(
  columns: readonly MultiColumnColumn[],
  columnId: string,
  paneId: string,
): MultiColumnColumn[] {
  return columns.map((col) =>
    col.id === columnId && col.tabs.some((tab) => tab.id === paneId)
      ? { ...col, selectedPaneId: paneId }
      : col,
  );
}

export function setPaneAccountScope(
  columns: readonly MultiColumnColumn[],
  paneId: string,
  accountScope: PaneAccountScope,
): MultiColumnColumn[] {
  return columns.map((col) => {
    if (!col.tabs.some((tab) => tab.id === paneId)) return col;
    return {
      ...col,
      tabs: col.tabs.map((tab) =>
        tab.id === paneId
          ? { ...tab, accountScope: sanitizeAccountScope(tab.section, accountScope) }
          : tab,
      ),
    };
  });
}

export function setPaneTarget(
  columns: readonly MultiColumnColumn[],
  paneId: string,
  target: string | undefined,
): MultiColumnColumn[] {
  return columns.map((col) => {
    if (!col.tabs.some((tab) => tab.id === paneId)) return col;
    return {
      ...col,
      tabs: col.tabs.map((tab) =>
        tab.id === paneId ? { ...tab, target } : tab,
      ),
    };
  });
}

export function setColumnWidth(
  columns: readonly MultiColumnColumn[],
  columnId: string,
  width: number,
): MultiColumnColumn[] {
  const clamped = clampColumnWidth(width);
  return columns.map((col) =>
    col.id === columnId ? { ...col, width: clamped } : col,
  );
}

export function isMultiColumnConfiguration(
  columns: readonly MultiColumnColumn[],
): boolean {
  return columns.length > 1 || columns.some((col) => col.tabs.length > 1);
}

export function smartLayoutName(columns: readonly MultiColumnColumn[]): string {
  const labels = columns
    .slice(0, 2)
    .map((col) => {
      const pane = activePaneForColumn(col);
      return pane ? getSectionDefinition(pane.section).label : null;
    })
    .filter((label): label is string => !!label);
  return labels.length > 0 ? labels.join(" + ") : "Custom Layout";
}

export function cloneColumns(
  columns: readonly MultiColumnColumn[],
): MultiColumnColumn[] {
  return columns.map((col) => ({
    ...col,
    tabs: col.tabs.map((tab) => ({ ...tab })),
  }));
}
