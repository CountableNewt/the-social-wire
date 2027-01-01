export const MAX_COLUMNS = 10;
export const DEFAULT_COLUMN_WIDTH = 400;
export const WIDE_COLUMN_WIDTH = 700;
export const WIDE_COLUMN_THRESHOLD = 640;
export const MIN_COLUMN_WIDTH = 300;
export const MAX_COLUMN_WIDTH = 960;

export type MultiColumnSectionId =
  | "saved"
  | "archive"
  | "social:home"
  | "social:explore"
  | "social:notifications"
  | "social:messages"
  | "social:bookmarks"
  | "social:drafts"
  | "social:lists"
  | "social:feeds"
  | "reader:subscribed"
  | "reader:following"
  | "tools:livePost"
  | "tools:articles"
  | "tools:livestream"
  | "tools:delegatedAccounts"
  | "tools:contentCalendar"
  | "tools:analytics"
  | "media:podcasts"
  | "media:streams"
  | "media:minis";

/**
 * Account scope bound to a single pane:
 * - "personal": the signed-in primary account
 * - "all": merged across personal + linked delegated accounts (when supported)
 * - `did:...`: a specific delegated brand account DID
 */
export type PaneAccountScope = "personal" | "all" | (string & {});

export type DropZone = "left" | "middle" | "right";

export type MultiColumnDropTarget =
  | { kind: "solo"; zone: DropZone }
  | { kind: "column"; columnId: string }
  | { kind: "between"; index: number }
  | { kind: "end" };

export interface MultiColumnPane {
  id: string;
  section: MultiColumnSectionId;
  accountScope: PaneAccountScope;
  /** Optional section-specific sub-target (e.g. feed URI for social:home). */
  target?: string;
}

export interface MultiColumnColumn {
  id: string;
  width: number;
  selectedPaneId: string;
  tabs: MultiColumnPane[];
}

export interface SavedColumnLayout {
  id: string;
  name: string;
  columns: MultiColumnColumn[];
  updatedAt: number;
}

export type MultiColumnDragPayload =
  | {
      kind: "section";
      section: MultiColumnSectionId;
      label: string;
    }
  | {
      kind: "pane";
      paneId: string;
      section: MultiColumnSectionId;
      label: string;
      accountScope: PaneAccountScope;
    };

export interface MultiColumnDragSession {
  payload: MultiColumnDragPayload;
  clientX: number;
  clientY: number;
  hoverTarget: MultiColumnDropTarget | null;
}
