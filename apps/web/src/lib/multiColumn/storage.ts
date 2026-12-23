import { clampColumnWidth, sanitizeAccountScope } from "./operations";
import { isMultiColumnSectionId } from "./sections";
import {
  MAX_COLUMNS,
  type MultiColumnColumn,
  type MultiColumnPane,
  type SavedColumnLayout,
} from "./types";

const STORAGE_KEY_PREFIX = "the-social-wire.multi-column-layouts.v1";

function storageKey(viewerDid: string): string {
  return `${STORAGE_KEY_PREFIX}:${viewerDid}`;
}

function parsePane(raw: unknown): MultiColumnPane | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<MultiColumnPane>;
  if (typeof candidate.id !== "string" || !candidate.id) return null;
  if (!isMultiColumnSectionId(candidate.section)) return null;
  const scope =
    typeof candidate.accountScope === "string" && candidate.accountScope
      ? sanitizeAccountScope(candidate.section, candidate.accountScope)
      : "personal";
  return {
    id: candidate.id,
    section: candidate.section,
    accountScope: scope,
    ...(typeof candidate.target === "string" && candidate.target
      ? { target: candidate.target }
      : {}),
  };
}

function parseColumn(raw: unknown): MultiColumnColumn | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<MultiColumnColumn>;
  if (typeof candidate.id !== "string" || !candidate.id) return null;
  if (!Array.isArray(candidate.tabs)) return null;
  const tabs = candidate.tabs
    .map(parsePane)
    .filter((pane): pane is MultiColumnPane => pane !== null);
  if (tabs.length === 0) return null;
  const selectedPaneId =
    typeof candidate.selectedPaneId === "string" &&
    tabs.some((tab) => tab.id === candidate.selectedPaneId)
      ? candidate.selectedPaneId
      : tabs[0].id;
  return {
    id: candidate.id,
    width: clampColumnWidth(Number(candidate.width)),
    selectedPaneId,
    tabs,
  };
}

function parseLayout(raw: unknown): SavedColumnLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<SavedColumnLayout>;
  if (typeof candidate.id !== "string" || !candidate.id) return null;
  if (typeof candidate.name !== "string" || !candidate.name.trim()) return null;
  if (!Array.isArray(candidate.columns)) return null;
  const columns = candidate.columns
    .slice(0, MAX_COLUMNS)
    .map(parseColumn)
    .filter((col): col is MultiColumnColumn => col !== null);
  if (columns.length === 0) return null;
  return {
    id: candidate.id,
    name: candidate.name.trim(),
    columns,
    updatedAt:
      typeof candidate.updatedAt === "number" && Number.isFinite(candidate.updatedAt)
        ? candidate.updatedAt
        : Date.now(),
  };
}

export function loadSavedLayouts(
  storage: Pick<Storage, "getItem"> | null | undefined,
  viewerDid: string,
): SavedColumnLayout[] {
  if (!storage || !viewerDid) return [];
  try {
    const raw = storage.getItem(storageKey(viewerDid));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(parseLayout)
      .filter((layout): layout is SavedColumnLayout => layout !== null);
  } catch {
    return [];
  }
}

export function saveSavedLayouts(
  storage: Pick<Storage, "setItem"> | null | undefined,
  viewerDid: string,
  layouts: readonly SavedColumnLayout[],
): void {
  if (!storage || !viewerDid) return;
  try {
    storage.setItem(storageKey(viewerDid), JSON.stringify(layouts));
  } catch {
    // Ignore quota or private-browsing storage errors cleanly.
  }
}
