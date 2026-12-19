"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@/hooks/useAuth";
import type { ArticleListFilter } from "@/lib/entryArticleFilter";
import type { PublicationTab } from "@/components/AppSidebar/appSidebarConstants";
import {
  loadSidebarPublicationTab,
  saveSidebarPublicationTab,
} from "@/lib/sidebarPublicationTabStorage";
import {
  loadArticleListFilter,
  saveArticleListFilter,
} from "@/lib/articleListFilterStorage";
import { useSidebarExpandedKeys } from "@/hooks/useSidebarExpandedKeys";

export type SidebarChromeContextValue = {
  selectedFolderUri: string | null;
  setSelectedFolderUri: (uri: string | null) => void;
  articleListFilter: ArticleListFilter;
  setArticleListFilter: (filter: ArticleListFilter) => void;
  isArticleListColumnOpen: boolean;
  setIsArticleListColumnOpen: (isOpen: boolean) => void;
  publicationTab: PublicationTab;
  setPublicationTab: (tab: PublicationTab) => void;
  sidebarExpandedKeys: Set<string>;
  toggleSidebarExpandedKey: (key: string) => void;
  syncSidebarFolderExpandKeys: (folderUris: string[]) => void;
};

const SidebarChromeContext = createContext<SidebarChromeContextValue | null>(
  null
);

function loadInitialPublicationTab(): PublicationTab {
  return "subscribed";
}

export function SidebarChromeProvider({ children }: { children: ReactNode }) {
  const [selectedFolderUri, setSelectedFolderUri] = useState<string | null>(null);
  const [articleListFilter, setArticleListFilterState] =
    useState<ArticleListFilter>("all");
  const [isArticleListColumnOpen, setIsArticleListColumnOpen] = useState(true);
  const [publicationTab, setPublicationTabState] =
    useState<PublicationTab>(loadInitialPublicationTab);
  const { session } = useAuth();
  const {
    keys: sidebarExpandedKeys,
    toggle: toggleSidebarExpandedKey,
    migrate: syncSidebarFolderExpandKeys,
  } = useSidebarExpandedKeys(session?.did);

  useEffect(() => {
    if (typeof window === "undefined") return;
    queueMicrotask(() => {
      setPublicationTabState(loadSidebarPublicationTab(window.localStorage));
      setArticleListFilterState(loadArticleListFilter(window.localStorage));
    });
  }, []);

  const setPublicationTab = useCallback((tab: PublicationTab) => {
    setPublicationTabState(tab);
    if (typeof window !== "undefined") {
      saveSidebarPublicationTab(window.localStorage, tab);
    }
  }, []);

  const setArticleListFilter = useCallback((filter: ArticleListFilter) => {
    setArticleListFilterState(filter);
    if (typeof window !== "undefined") {
      saveArticleListFilter(window.localStorage, filter);
    }
  }, []);

  const value = useMemo(
    (): SidebarChromeContextValue => ({
      selectedFolderUri,
      setSelectedFolderUri,
      articleListFilter,
      setArticleListFilter,
      isArticleListColumnOpen,
      setIsArticleListColumnOpen,
      publicationTab,
      setPublicationTab,
      sidebarExpandedKeys,
      toggleSidebarExpandedKey,
      syncSidebarFolderExpandKeys,
    }),
    [
      selectedFolderUri,
      articleListFilter,
      setArticleListFilter,
      isArticleListColumnOpen,
      publicationTab,
      sidebarExpandedKeys,
      toggleSidebarExpandedKey,
      syncSidebarFolderExpandKeys,
      setPublicationTab,
    ]
  );

  return (
    <SidebarChromeContext.Provider value={value}>
      {children}
    </SidebarChromeContext.Provider>
  );
}

export function useSidebarChrome(): SidebarChromeContextValue {
  const ctx = useContext(SidebarChromeContext);
  if (!ctx) {
    throw new Error("useSidebarChrome must be used within SidebarChromeProvider");
  }
  return ctx;
}
