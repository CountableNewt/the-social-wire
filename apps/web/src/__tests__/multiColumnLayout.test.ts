import { describe, expect, it } from "bun:test";
import {
  canDropOnColumn,
  canInsertColumnAt,
  clampColumnWidth,
  createColumnWithPane,
  createPane,
  dropPaneAtColumnIndex,
  dropPaneIntoColumns,
  removePaneFromColumns,
  selectTabInColumn,
  setColumnWidth,
  setPaneAccountScope,
  smartLayoutName,
} from "@/lib/multiColumn/operations";
import { sectionIdFromRoute } from "@/lib/multiColumn/sections";
import { loadSavedLayouts, saveSavedLayouts } from "@/lib/multiColumn/storage";
import {
  DEFAULT_COLUMN_WIDTH,
  MAX_COLUMNS,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  type SavedColumnLayout,
} from "@/lib/multiColumn/types";

describe("multi-column layout operations", () => {
  it("inserts new columns left/right and stacks tabs in the middle zone", () => {
    const first = createColumnWithPane(createPane("social:home", "personal"));

    const addedRight = dropPaneIntoColumns(
      [first],
      { kind: "new", pane: createPane("tools:livePost") },
      first.id,
      "right",
    );
    expect(addedRight.columns).toHaveLength(2);
    expect(addedRight.columns[1].tabs[0].section).toBe("tools:livePost");

    const addedLeft = dropPaneIntoColumns(
      addedRight.columns,
      { kind: "new", pane: createPane("saved") },
      first.id,
      "left",
    );
    expect(addedLeft.columns).toHaveLength(3);
    expect(addedLeft.columns[0].tabs[0].section).toBe("saved");

    const stacked = dropPaneIntoColumns(
      addedLeft.columns,
      { kind: "new", pane: createPane("social:notifications", "all") },
      first.id,
      "middle",
    );
    expect(stacked.columns).toHaveLength(3);
    const middleCol = stacked.columns.find((col) => col.id === first.id)!;
    expect(middleCol.tabs).toHaveLength(2);
    expect(middleCol.selectedPaneId).toBe(middleCol.tabs[1].id);
  });

  it("enforces the 10-column maximum while still allowing middle-zone tab stacking", () => {
    let columns = [createColumnWithPane(createPane("social:home"))];
    for (let i = 1; i < MAX_COLUMNS; i += 1) {
      const res = dropPaneIntoColumns(
        columns,
        { kind: "new", pane: createPane("social:notifications") },
        columns[columns.length - 1].id,
        "right",
      );
      expect(res.rejectedReason).toBeUndefined();
      columns = res.columns;
    }
    expect(columns).toHaveLength(MAX_COLUMNS);

    const rejected = dropPaneIntoColumns(
      columns,
      { kind: "new", pane: createPane("tools:livePost") },
      columns[0].id,
      "right",
    );
    expect(rejected.rejectedReason).toBe("max-columns");
    expect(rejected.columns).toHaveLength(MAX_COLUMNS);

    const allowedTab = dropPaneIntoColumns(
      columns,
      { kind: "new", pane: createPane("tools:livePost") },
      columns[0].id,
      "middle",
    );
    expect(allowedTab.rejectedReason).toBeUndefined();
    expect(allowedTab.columns).toHaveLength(MAX_COLUMNS);
    expect(allowedTab.columns[0].tabs).toHaveLength(2);
  });

  it("moves existing tabs between columns and collapses emptied columns", () => {
    const colA = createColumnWithPane(createPane("tools:livePost"));
    const colB = createColumnWithPane(createPane("social:home"));
    const paneBId = colB.tabs[0].id;

    const merged = dropPaneIntoColumns(
      [colA, colB],
      { kind: "existing", paneId: paneBId },
      colA.id,
      "middle",
    );
    expect(merged.columns).toHaveLength(1);
    expect(merged.columns[0].tabs).toHaveLength(2);

    const splitOut = dropPaneIntoColumns(
      merged.columns,
      { kind: "existing", paneId: paneBId },
      merged.columns[0].id,
      "right",
    );
    expect(splitOut.columns).toHaveLength(2);
    expect(splitOut.columns[0].tabs).toHaveLength(1);
    expect(splitOut.columns[1].tabs[0].id).toBe(paneBId);
  });

  it("inserts columns between existing columns, at the start/end, and reorders without losing widths", () => {
    const colA = createColumnWithPane(createPane("reader:subscribed"), 520);
    const colB = createColumnWithPane(createPane("social:notifications"), 440);
    const initial = [colA, colB];

    // Insert between colA and colB
    const between = dropPaneAtColumnIndex(
      initial,
      { kind: "new", pane: createPane("social:home") },
      1,
    );
    expect(between.columns.map((col) => col.tabs[0].section)).toEqual([
      "reader:subscribed",
      "social:home",
      "social:notifications",
    ]);

    // Append at the end
    const appended = dropPaneAtColumnIndex(
      between.columns,
      { kind: "new", pane: createPane("saved") },
      between.columns.length,
    );
    expect(appended.columns.map((col) => col.tabs[0].section)).toEqual([
      "reader:subscribed",
      "social:home",
      "social:notifications",
      "saved",
    ]);

    // Reorder lone-tab colA past colB (preserves id & width)
    const reordered = dropPaneAtColumnIndex(
      initial,
      { kind: "existing", paneId: colA.tabs[0].id },
      initial.length,
    );
    expect(reordered.columns.map((col) => col.id)).toEqual([colB.id, colA.id]);
    expect(reordered.columns[1].width).toBe(520);

    // Dropping a lone-tab column into its own adjacent slot is a no-op
    const noopLeft = dropPaneAtColumnIndex(
      initial,
      { kind: "existing", paneId: colA.tabs[0].id },
      0,
    );
    expect(noopLeft.rejectedReason).toBe("noop");
    const noopBetween = dropPaneAtColumnIndex(
      initial,
      { kind: "existing", paneId: colA.tabs[0].id },
      1,
    );
    expect(noopBetween.rejectedReason).toBe("noop");

    // Eligibility helpers match the same rules
    const dragColA = {
      kind: "pane" as const,
      paneId: colA.tabs[0].id,
      section: "reader:subscribed" as const,
      accountScope: "personal" as const,
      label: "Subscribed",
    };
    expect(canDropOnColumn(initial, dragColA, colA.id)).toBe(false);
    expect(canDropOnColumn(initial, dragColA, colB.id)).toBe(true);
    expect(canInsertColumnAt(initial, dragColA, 0)).toBe(false);
    expect(canInsertColumnAt(initial, dragColA, 1)).toBe(false);
    expect(canInsertColumnAt(initial, dragColA, 2)).toBe(true);
  });

  it("sanitizes account scope per section and clamps column widths", () => {
    const colHome = createColumnWithPane(createPane("social:home", "personal"));
    const colNotif = createColumnWithPane(createPane("social:notifications", "all"));
    const colLive = createColumnWithPane(createPane("tools:livePost", "personal"));

    const updatedHome = setPaneAccountScope(
      [colHome],
      colHome.tabs[0].id,
      "did:plc:brand",
    );
    expect(updatedHome[0].tabs[0].accountScope).toBe("did:plc:brand");

    // social:home does not support "all" merged scope -> falls back to "personal"
    const invalidAllHome = setPaneAccountScope(
      [colHome],
      colHome.tabs[0].id,
      "all",
    );
    expect(invalidAllHome[0].tabs[0].accountScope).toBe("personal");

    // notifications supports "all" and specific brand DIDs
    const brandNotif = setPaneAccountScope(
      [colNotif],
      colNotif.tabs[0].id,
      "did:plc:brand",
    );
    expect(brandNotif[0].tabs[0].accountScope).toBe("did:plc:brand");

    // tools:livePost is personal-only currently
    const liveAttempt = setPaneAccountScope(
      [colLive],
      colLive.tabs[0].id,
      "did:plc:brand",
    );
    expect(liveAttempt[0].tabs[0].accountScope).toBe("personal");

    expect(clampColumnWidth(100)).toBe(MIN_COLUMN_WIDTH);
    expect(clampColumnWidth(2000)).toBe(MAX_COLUMN_WIDTH);
    expect(clampColumnWidth(Number.NaN)).toBe(DEFAULT_COLUMN_WIDTH);

    const resized = setColumnWidth([colHome], colHome.id, 720);
    expect(resized[0].width).toBe(720);

    const removed = removePaneFromColumns([colHome, colNotif], colHome.tabs[0].id);
    expect(removed.columns).toHaveLength(1);
    expect(removed.focusedColumnId).toBe(colNotif.id);

    const selected = selectTabInColumn([colHome], colHome.id, colHome.tabs[0].id);
    expect(selected[0].selectedPaneId).toBe(colHome.tabs[0].id);
    expect(smartLayoutName([colLive, colHome])).toBe("Live Post + Home");
  });

  it("maps app routes to multi-column sections and round-trips saved layouts in storage", () => {
    expect(sectionIdFromRoute("/social")).toBe("social:home");
    expect(sectionIdFromRoute("/social/notifications")).toBe("social:notifications");
    expect(sectionIdFromRoute("/live-post")).toBe("tools:livePost");
    expect(sectionIdFromRoute("/saved")).toBe("saved");
    expect(sectionIdFromRoute("/read", new URLSearchParams("feed=following"))).toBe(
      "reader:following",
    );
    expect(sectionIdFromRoute("/read", new URLSearchParams("feed=subscribed"))).toBe(
      "reader:subscribed",
    );

    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    };
    const layouts: SavedColumnLayout[] = [
      {
        id: "lay_1",
        name: "Live Coverage",
        updatedAt: 12345,
        columns: [
          createColumnWithPane(createPane("tools:livePost"), 700),
          createColumnWithPane(createPane("social:home", "did:plc:brand"), 400),
        ],
      },
    ];
    saveSavedLayouts(storage, "did:plc:viewer", layouts);
    const loaded = loadSavedLayouts(storage, "did:plc:viewer");
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe("Live Coverage");
    expect(loaded[0].columns[0].width).toBe(700);
    expect(loaded[0].columns[1].tabs[0].accountScope).toBe("did:plc:brand");
  });
});
