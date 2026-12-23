"use client";

import { useState } from "react";
import { ChevronRight, Columns3, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SidebarGroup, SidebarMenu, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { useMultiColumnLayoutOptional } from "@/contexts/MultiColumnLayoutContext";
import { smartLayoutName } from "@/lib/multiColumn/operations";
import { MAX_COLUMNS } from "@/lib/multiColumn/types";
import { cn } from "@/lib/utils";

/**
 * Compact "Layouts" tab placed directly above Read Later in AppSidebar.
 * Opens a saved-layouts picker with Save / Update / Delete / Single View actions.
 */
export function SidebarLayoutsTab() {
  const layout = useMultiColumnLayoutOptional();
  const { setOpenMobile } = useSidebar();
  const [open, setOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  if (!layout) return null;

  const {
    savedLayouts,
    activeSavedLayout,
    dirty,
    columns,
    isMultiColumnActive,
    openSavedLayout,
    saveCurrentLayout,
    updateActiveSavedLayout,
    deleteSavedLayout,
    exitMultiColumn,
  } = layout;

  const unsavedMulti = isMultiColumnActive && !activeSavedLayout;
  const subtitle = activeSavedLayout
    ? `${activeSavedLayout.name}${dirty ? " •" : ""} · ${columns.length}/${MAX_COLUMNS}`
    : unsavedMulti
      ? `Unsaved · ${columns.length} Cols · Save`
      : savedLayouts.length === 1
        ? "1 Saved Layout"
        : `${savedLayouts.length} Saved Layouts`;

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setNameDraft("");
    }
    setOpen(nextOpen);
  }

  function handleSave() {
    saveCurrentLayout(nameDraft);
    setNameDraft("");
    setOpen(false);
  }

  return (
    <SidebarGroup className="pb-1 pt-0">
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu open={open} onOpenChange={handleOpenChange}>
            <DropdownMenuTrigger
              type="button"
              aria-label="Saved Layouts"
              data-sidebar-layouts-trigger="true"
              className={cn(
                "flex w-full min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-1.5",
                unsavedMulti
                  ? "border-dashed border-primary/65 bg-primary/10 text-sidebar-foreground hover:bg-primary/15"
                  : activeSavedLayout
                    ? "border-primary/45 bg-primary/10 text-sidebar-foreground hover:bg-primary/15"
                    : "border-sidebar-border/80 bg-sidebar-accent/40 text-sidebar-foreground hover:border-primary/35 hover:bg-sidebar-accent",
              )}
            >
              <Columns3 className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="flex min-w-0 flex-1 flex-col leading-tight group-data-[collapsible=icon]:hidden">
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  <span>Layouts</span>
                  {unsavedMulti || dirty ? (
                    <span
                      aria-hidden="true"
                      className="size-1.5 rounded-full bg-primary"
                    />
                  ) : null}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  {subtitle}
                </span>
              </div>
              <ChevronRight
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="right"
              align="start"
              sideOffset={8}
              className="w-72 p-0"
            >
              <div className="flex items-center justify-between border-b border-border/70 px-3 py-2">
                <span className="text-xs font-semibold">Saved Layouts</span>
                <span className="text-[11px] text-muted-foreground">
                  {columns.length > 0 ? `${columns.length}/${MAX_COLUMNS} Cols` : "Drag Any Tab"}
                </span>
              </div>

              <div className="max-h-60 space-y-1 overflow-y-auto p-2">
                {savedLayouts.length === 0 ? (
                  <p className="px-2 py-3 text-xs text-muted-foreground">
                    No saved layouts yet. Drag any sidebar item into the page to create columns, then save it here.
                  </p>
                ) : (
                  savedLayouts.map((saved) => {
                    const isSelected = activeSavedLayout?.id === saved.id;
                    const tabCount = saved.columns.reduce(
                      (sum, col) => sum + col.tabs.length,
                      0,
                    );
                    return (
                      <div
                        key={saved.id}
                        className={cn(
                          "flex items-center gap-1 rounded-lg border px-2 py-1.5 transition-colors",
                          isSelected
                            ? "border-primary/40 bg-primary/10"
                            : "border-transparent hover:bg-muted/70",
                        )}
                      >
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          onClick={() => {
                            openSavedLayout(saved.id);
                            setOpen(false);
                            setOpenMobile(false);
                          }}
                        >
                          <Columns3
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-foreground">
                              {saved.name}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {saved.columns.length}{" "}
                              {saved.columns.length === 1 ? "Column" : "Columns"} ·{" "}
                              {tabCount} {tabCount === 1 ? "Tab" : "Tabs"}
                            </p>
                          </div>
                        </button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Delete ${saved.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            deleteSavedLayout(saved.id);
                          }}
                        >
                          <Trash2 className="size-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="space-y-2 border-t border-border/70 bg-muted/30 p-2.5">
                {isMultiColumnActive ? (
                  <>
                    <div className="flex items-center gap-1.5">
                      <Input
                        aria-label="Layout Name"
                        value={nameDraft}
                        onChange={(event) => setNameDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            handleSave();
                          }
                        }}
                        placeholder={smartLayoutName(columns)}
                        className="h-8 text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        className="h-8 shrink-0 px-2.5 text-xs"
                        onClick={handleSave}
                      >
                        Save
                      </Button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {activeSavedLayout && dirty ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="h-7 flex-1 text-xs"
                          onClick={() => {
                            updateActiveSavedLayout();
                            setOpen(false);
                          }}
                        >
                          Update Saved
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 flex-1 text-xs"
                        onClick={() => {
                          exitMultiColumn();
                          setOpen(false);
                        }}
                      >
                        Single View
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    Drag any sidebar item onto the left, center, or right of the page to build up to {MAX_COLUMNS} columns.
                  </p>
                )}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
}
