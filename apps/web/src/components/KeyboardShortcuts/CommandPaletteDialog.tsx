"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  Bell,
  Bookmark,
  Compass,
  FilePenLine,
  Folder,
  House,
  Keyboard,
  List,
  MessagesSquare,
  Newspaper,
  Rss,
  Search,
  Settings,
  SquarePen,
  User,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useSidebarProjection } from "@/contexts/PublicationSidebarContext";
import { availableSidebarTools } from "@/lib/sidebarTools";
import { requestSocialHomeRefresh } from "@/lib/socialHomeRefresh";
import { rkeyFromURI } from "@/lib/pdsClient";
import { isMacPlatform } from "@/lib/keyboardShortcuts";
import { ShortcutKeyCombo } from "./ShortcutKeyBadge";
import { cn } from "@/lib/utils";

type PaletteItem = {
  id: string;
  section: "Actions" | "Destinations" | "Folders" | "Publications";
  label: string;
  subtitle?: string;
  keywords?: string;
  icon: React.ComponentType<{ className?: string }>;
  combo?: readonly string[];
  sequence?: boolean;
  onSelect: () => void;
};

type CommandPaletteDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenPostComposer: () => void;
  onOpenShortcutsHelp: () => void;
};

export function CommandPaletteDialog({
  open,
  onOpenChange,
  onOpenPostComposer,
  onOpenShortcutsHelp,
}: CommandPaletteDialogProps) {
  const terms = useSocialTerminology();
  const router = useRouter();
  const { allPublicationRows, folders } = useSidebarProjection();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const mac = isMacPlatform();

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setQuery("");
      setActiveIndex(0);
    }
    onOpenChange(nextOpen);
  }

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      setQuery("");
      setActiveIndex(0);
      inputRef.current?.focus();
    });
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const navigate = (href: string) => {
      onOpenChange(false);
      if (href === "/social") requestSocialHomeRefresh();
      router.push(href);
    };

    const actions: PaletteItem[] = [
      {
        id: "action:new-post",
        section: "Actions",
        label: `New ${terms.post}`,
        subtitle: `Compose a ${terms.post} or Thread`,
        keywords: "compose write social thread",
        icon: SquarePen,
        combo: ["mod", "N"],
        onSelect: () => {
          onOpenChange(false);
          onOpenPostComposer();
        },
      },
      {
        id: "action:shortcuts",
        section: "Actions",
        label: "Keyboard Shortcuts",
        subtitle: "View All Shortcuts",
        keywords: "help keys hotkeys",
        icon: Keyboard,
        combo: ["?"],
        onSelect: () => {
          onOpenChange(false);
          onOpenShortcutsHelp();
        },
      },
      {
        id: "action:settings",
        section: "Actions",
        label: "Settings",
        subtitle: "Account and App Preferences",
        keywords: "preferences theme appearance",
        icon: Settings,
        combo: ["G", ","],
        sequence: true,
        onSelect: () => navigate("/me/settings"),
      },
    ];

    const destinations: PaletteItem[] = [
      { id: "dest:social", section: "Destinations", label: "Social Home", icon: House, combo: ["G", "H"], sequence: true, onSelect: () => navigate("/social") },
      { id: "dest:explore", section: "Destinations", label: "Explore", icon: Compass, combo: ["G", "E"], sequence: true, onSelect: () => navigate("/social/explore") },
      { id: "dest:notifications", section: "Destinations", label: "Notifications", icon: Bell, combo: ["G", "N"], sequence: true, onSelect: () => navigate("/social/notifications") },
      { id: "dest:messages", section: "Destinations", label: "Messages", keywords: "dms chat", icon: MessagesSquare, combo: ["G", "M"], sequence: true, onSelect: () => navigate("/social/messages") },
      { id: "dest:bookmarks", section: "Destinations", label: "Bookmarks", icon: Bookmark, combo: ["G", "B"], sequence: true, onSelect: () => navigate("/social/bookmarks") },
      { id: "dest:drafts", section: "Destinations", label: "Drafts", icon: FilePenLine, combo: ["G", "D"], sequence: true, onSelect: () => navigate("/social/drafts") },
      { id: "dest:lists", section: "Destinations", label: "Social Lists", icon: List, onSelect: () => navigate("/social/lists") },
      { id: "dest:feeds", section: "Destinations", label: "Social Feeds", icon: Rss, onSelect: () => navigate("/social/feeds") },
      { id: "dest:read", section: "Destinations", label: "Reader", subtitle: "Subscribed & Following Feeds", icon: Newspaper, combo: ["G", "R"], sequence: true, onSelect: () => navigate("/read") },
      { id: "dest:saved", section: "Destinations", label: "Saved", subtitle: "Read Later", icon: Bookmark, combo: ["G", "S"], sequence: true, onSelect: () => navigate("/saved") },
      { id: "dest:archive", section: "Destinations", label: "Archive", icon: Archive, combo: ["G", "A"], sequence: true, onSelect: () => navigate("/archive") },
      { id: "dest:profile", section: "Destinations", label: "Profile", icon: User, combo: ["G", "P"], sequence: true, onSelect: () => navigate("/me") },
      ...availableSidebarTools().map((tool) => ({
        id: `dest:tool:${tool.id}`,
        section: "Destinations" as const,
        label: tool.title,
        icon: tool.icon,
        onSelect: () => navigate(tool.href),
      })),
    ];

    const folderItems: PaletteItem[] = folders.map((folder) => {
      const rkey = rkeyFromURI(folder.uri);
      return {
        id: `folder:${folder.uri}`,
        section: "Folders",
        label: folder.value.name,
        subtitle: "Folder",
        icon: Folder,
        onSelect: () => navigate(`/read?folder=${encodeURIComponent(rkey)}`),
      };
    });

    const publicationItems: PaletteItem[] = allPublicationRows.map((pub) => ({
      id: `pub:${pub.publicationId}`,
      section: "Publications",
      label: pub.title || pub.publicationId,
      subtitle: pub.authorHandle ? `@${pub.authorHandle}` : undefined,
      keywords: [pub.authorHandle, pub.publicationId].filter(Boolean).join(" "),
      icon: Rss,
      onSelect: () => navigate(`/read/${encodeURIComponent(pub.publicationId)}`),
    }));

    return [...actions, ...destinations, ...folderItems, ...publicationItems];
  }, [terms.post, allPublicationRows, folders, onOpenChange, onOpenPostComposer, onOpenShortcutsHelp, router]);

  const filtered = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return items.slice(0, 30);
    const terms = trimmed.split(/\s+/);
    return items
      .filter((item) => {
        const haystack = `${item.label} ${item.subtitle ?? ""} ${item.keywords ?? ""} ${item.section}`.toLowerCase();
        return terms.every((term) => haystack.includes(term));
      })
      .slice(0, 40);
  }, [items, query]);

  const boundedIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : -1;

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((current) => (current + 1) % filtered.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((current) => (current - 1 + filtered.length) % filtered.length);
      }
      return;
    }
    if (event.key === "Enter" && boundedIndex >= 0) {
      event.preventDefault();
      filtered[boundedIndex]?.onSelect();
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(80svh,36rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
      >
        <DialogTitle className="sr-only">Quick Switcher</DialogTitle>
        <DialogDescription className="sr-only">
          Jump to a destination, publication, folder, or action.
        </DialogDescription>

        <div className="flex items-center gap-2 border-b px-3.5 py-2.5">
          <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <Input
            ref={inputRef}
            aria-label="Quick Switcher"
            placeholder="Jump to a Publication, Destination, or Action…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
          />
          <kbd className="hidden h-5 items-center rounded border border-border/80 bg-muted/60 px-1.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
            Esc
          </kbd>
        </div>

        <div
          role="listbox"
          aria-label="Quick Switcher Results"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2"
        >
          {filtered.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              No Matching Destinations or Publications.
            </p>
          ) : (
            filtered.map((item, index) => {
              const Icon = item.icon;
              const selected = index === boundedIndex;
              const showSectionHeader =
                index === 0 || filtered[index - 1]?.section !== item.section;
              return (
                <div key={item.id}>
                  {showSectionHeader ? (
                    <p className="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground first:pt-1">
                      {item.section}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={item.onSelect}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm transition-colors",
                      selected
                        ? "bg-accent text-accent-foreground"
                        : "text-foreground hover:bg-accent/60",
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{item.label}</span>
                      {item.subtitle ? (
                        <span className="block truncate text-xs text-muted-foreground">
                          {item.subtitle}
                        </span>
                      ) : null}
                    </span>
                    {item.combo ? (
                      <ShortcutKeyCombo
                        combo={item.combo}
                        mac={mac}
                        sequence={item.sequence}
                      />
                    ) : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
