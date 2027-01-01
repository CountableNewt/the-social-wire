"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { LogOut, Bookmark, Archive } from "lucide-react";
import { sidebarNavigation } from "@/lib/sidebarNavigation";
import { selectedTopic, type TopicNavigation } from "@/lib/articleTopics";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarResizeHandle,
  useSidebar,
} from "@/components/ui/sidebar";
import { FloatingChromeSurface } from "@/components/shared/FloatingChromeSurface";
import { floatingSidebarLayoutClassName } from "@/components/shared/floatingSidebarStyles";
import { Avatar } from "@/components/shared/Avatar";
import { SidebarFoldersSection } from "./SidebarFoldersSection";
import { SkyreaderListContents } from "./SkyreaderListContents";
import { SidebarListPublicationsSection } from "./SidebarListPublicationsSection";
import { SidebarPublicationsSection } from "./SidebarPublicationsSection";
import { startSocialNavigationTiming } from "@/hooks/useSocialNavigationTiming";
import { useSocialUnreadCounts } from "@/hooks/useSocialUnreadCounts";
import { useAuth } from "@/hooks/useAuth";
import { SocialProfileLink } from "@/components/Social/SocialProfileLink";
import {
  useSidebarBootstrap,
  useSidebarProjection,
} from "@/contexts/PublicationSidebarContext";
import { usePrefetchSidebarPublicationEntries } from "@/hooks/usePrefetchSidebarPublicationEntries";
import { useCrossClientReadSync } from "@/hooks/useCrossClientReadSync";
import { useSidebarUnreadController } from "@/hooks/useSidebarUnreadController";
import { useReadState } from "@/contexts/ReadStateContext";
import { useSidebarChrome } from "@/contexts/SidebarChromeContext";
import { useReadSidebarScopeOptional } from "@/contexts/ReadSidebarScopeContext";
import { useViewerProfile } from "@/hooks/useViewerProfile";
import { useLatrMergedHttpsSaves } from "@/hooks/useLatrSaved";
import { useConfiguredReadLaterService } from "@/hooks/useReadLaterPreferences";
import { useSembleCollectionItems } from "@/hooks/useSembleReadLater";
import { rkeyFromURI } from "@/lib/pdsClient";
import { type DiscoveredPublication } from "@/lib/atprotoClient";
import { completeUnreadTotalForPublications, unreadCountedAtLookup } from "@/lib/unreadCounts";
import { PublicationTabs } from "./PublicationTabs";
import { SidebarSocialSection } from "./SidebarSocialSection";
import { SidebarToolsSection } from "./SidebarToolsSection";
import { SidebarMediaSection } from "./SidebarMediaSection";
import { SidebarCountBadge } from "./SidebarCountBadge";
import { useFeedDisplayPreferences } from "@/hooks/useFeedDisplayPreferences";
import { defaultSidebarExpandedKeys } from "@/lib/sidebarExpandedKeysStorage";
import {
  DEFAULT_FEED_DISPLAY_PREFERENCES,
  feedDisplaysUnreadCount,
  type TopLevelFeed,
  type ReaderNavigationFeed,
} from "@/lib/feedPreferences";
import { sidebarPublicationRows } from "@/lib/publicationProjectionClient";
import { savedFeedSources } from "@/lib/savedFeedSources";
import {
  countSavedLinkCategories,
  parseSavedLinkCategory,
  type SavedLinkCategory,
} from "@/lib/savedLinkCategory";
import { SavedFeedSourcesSection } from "./SavedFeedSourcesSection";
import { SavedCategoryFilterSection } from "./SavedCategoryFilterSection";
import { activeReadFeedScope } from "@/lib/activeReadFeedScope";
import { useDesktopPublicationRail } from "@/hooks/useDesktopPublicationRail";
import { useClientHydrated } from "@/hooks/useClientHydrated";
import { AllFeedSidebarButton } from "./AllFeedSidebarButton";
import {
  currentAppSidebarFeed,
  sidebarFeedDataNeeds,
  isAllFeedRouteSelected,
} from "./appSidebarFeedSelection";
import { MobileFeedNavigation } from "./MobileFeedNavigation";
import { FeedbackDialog } from "./FeedbackDialog";
import { SidebarSettingsLink } from "./SidebarSettingsLink";
import { SidebarListsSection } from "./SidebarListsSection";
import { useStandardReaderList, useStandardReaderLists } from "@/hooks/useStandardReaderLists";
import type { StandardReaderList } from "@/lib/standardReaderListsClient";
import { AppSidebarBrandHeader } from "./AppSidebarBrandHeader";
import { SidebarLayoutsTab } from "@/components/MultiColumn/SidebarLayoutsTab";
import { useMultiColumnLayoutOptional } from "@/contexts/MultiColumnLayoutContext";
import { saveReaderFeedSelection } from "@/lib/readerFeedSelectionStorage";
import { readLaterSidebarButtonClassName } from "./readLaterSidebarButtonStyles";
import { navigateReaderFeed } from "@/lib/readerFeedNavigation";
import { isRetiredReaderFeed } from "@/lib/retiredReaderFeeds";

interface AppSidebarProps {
  selectedPubId: string | null;
  onSelectPub: (pubId: string) => void;
  showPublicationsRail?: boolean;
}

const SERVER_SIDEBAR_EXPANDED_KEYS = defaultSidebarExpandedKeys();
const SERVER_PUBLICATION_UNREAD_COUNTS = new Map<string, number>();

export function AppSidebar({
  selectedPubId,
  onSelectPub,
  showPublicationsRail = true,
}: AppSidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { session, signOut } = useAuth();
  const socialUnread = useSocialUnreadCounts();
  const { setOpenMobile } = useSidebar();
  const multiColumn = useMultiColumnLayoutOptional();

  const readerLists = useStandardReaderLists();
  const viewerDidRef = useRef(session?.did);
  const creatorSearchEpoch = useRef(0);
  useEffect(() => { viewerDidRef.current = session?.did; creatorSearchEpoch.current += 1; }, [session?.did]);
  const [listsSearching, setListsSearching] = useState(false);
  const [creatorResults, setCreatorResults] = useState<StandardReaderList[]>([]);
  const listParam = searchParams.get("list");
  const isSkyreader = !!listParam?.startsWith("skyreader:") && (pathname === "/read" || pathname.startsWith("/read/"));
  const selectedListUri = pathname === "/read" || isSkyreader ? listParam : null;
  const selectedList = useStandardReaderList(isSkyreader ? null : selectedListUri);
  const selectedListUriRef = useRef(selectedListUri);
  useEffect(() => {
    selectedListUriRef.current = selectedListUri;
  }, [selectedListUri]);
  useEffect(() => { queueMicrotask(() => { setCreatorResults([]); setListsSearching(false); }); }, [session?.did]);
  const clientHydrated = useClientHydrated();
  const desktopPublicationRail = useDesktopPublicationRail();
  const [loggingOut, setLoggingOut] = useState(false);
  const {
    selectedFolderUri,
    setSelectedFolderUri,
    publicationTab,
    setPublicationTab,
    sidebarExpandedKeys,
    toggleSidebarExpandedKey,
    syncSidebarFolderExpandKeys,
  } = useSidebarChrome();
  const { isEntryRead, entryReadAt, pendingEntryReadState, pendingReadPublications, readEpoch } = useReadState();

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await signOut();
    } catch (err) {
      console.warn("Sign-out failed; redirecting to login", err);
    } finally {
      router.replace("/login");
      setLoggingOut(false);
    }
  }

  const {
    folders,
    prefsMap,
    allPublicationRows,
    folderMap,
    unfolderedPubs,
    followingTabPublications,
    unreadCountsByPublicationId,
    publicationSidebarProjection,
  } = useSidebarProjection();
  const skyreaderList = publicationSidebarProjection?.skyreaderLists?.find(list => list.id === `skyreader:${session?.did}`);
  const selectedSkyreaderGroup = skyreaderList?.id === selectedListUri
    ? skyreaderList
    : skyreaderList?.categories?.find(category => category.id === selectedListUri);
  const selectedSkyreaderTitle = selectedSkyreaderGroup?.title;
  const {
    folderPublicationsLoading: folderPublicationsListLoading,
    foldersListLoading,
    subscribedPublicationsLoading,
    followingPublicationsLoading,
    streamSelectedPublicationId,
    hasSidebarSnapshot,
    bootstrapStreamComplete,
  } = useSidebarBootstrap();
  const folderPublicationsLoading = folderPublicationsListLoading;
  const sidebarDependentDataEnabled = hasSidebarSnapshot && !!session;
  const secondaryReaderSyncEnabled =
    sidebarDependentDataEnabled && bootstrapStreamComplete;
  const configuredReadLater = useConfiguredReadLaterService();
  const usingSemble = configuredReadLater.serviceId === "semble";
  const { preferences: feedPreferences } = useFeedDisplayPreferences();
  const { savedRail, archiveRail, needsSaved, needsArchive, prefetchReader } =
    sidebarFeedDataNeeds(pathname, showPublicationsRail, feedPreferences);
  const { data: savedLinks = [] } = useLatrMergedHttpsSaves("active", {
    enabled: sidebarDependentDataEnabled && !usingSemble && needsSaved,
  });
  const { data: archivedLinks = [] } = useLatrMergedHttpsSaves("archived", {
    enabled: sidebarDependentDataEnabled && !usingSemble && needsArchive,
  });
  const sembleItems = useSembleCollectionItems(
    configuredReadLater.sembleConnection?.collectionUri,
    { enabled: sidebarDependentDataEnabled && usingSemble && needsSaved },
  );
  const readLaterRail = savedRail || archiveRail;
  const savedSidebarRows = useMemo(
    () =>
      readLaterRail && publicationSidebarProjection
        ? sidebarPublicationRows(publicationSidebarProjection)
        : [],
    [readLaterRail, publicationSidebarProjection],
  );
  const savedSources = useMemo(
    () => readLaterRail && !usingSemble
      ? savedFeedSources(archiveRail ? archivedLinks : savedLinks, savedSidebarRows)
      : [],
    [readLaterRail, usingSemble, archiveRail, archivedLinks, savedLinks, savedSidebarRows],
  );
  const selectedSavedSource = searchParams.get("source");
  const selectedSavedCategory = parseSavedLinkCategory(searchParams.get("type"));
  const savedCategoryCounts = useMemo(
    () => countSavedLinkCategories(savedRail ? savedLinks : []),
    [savedLinks, savedRail],
  );
  const selectSavedCategory = (category: SavedLinkCategory | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (category) params.set("type", category);
    else params.delete("type");
    const query = params.toString();
    router.replace(query ? `/saved?${query}` : "/saved");
  };
  const selectedFolderRkey = searchParams.get("folder");
  const selectedFeed = selectedListUri ? null : currentAppSidebarFeed({
    pathname,
    feedParam: searchParams.get("feed"),
    folderParam: selectedFolderRkey,
    publicationTab,
  });
  const currentFeed = isRetiredReaderFeed(selectedFeed) ? "subscribed" : selectedFeed;
  const allFeedSelected = isAllFeedRouteSelected({
    pathname,
    sourceParam: selectedSavedSource,
    folderParam: selectedFolderRkey,
  });

  useCrossClientReadSync(secondaryReaderSyncEnabled);

  usePrefetchSidebarPublicationEntries(
    allPublicationRows,
    secondaryReaderSyncEnabled && prefetchReader,
    selectedPubId ?? streamSelectedPublicationId,
    unreadCountsByPublicationId
  );

  const { data: cachedProfile, isLoading: profileLoading } = useViewerProfile();
  const profile = clientHydrated ? cachedProfile : undefined;

  const subscribedPublications = useMemo(() => {
    const seen = new Set<string>();
    const list: DiscoveredPublication[] = [];
    for (const f of folders) {
      const rkey = rkeyFromURI(f.uri);
      for (const p of folderMap.get(rkey) ?? []) {
        if (!seen.has(p.publicationId)) {
          seen.add(p.publicationId);
          list.push(p);
        }
      }
    }
    for (const p of unfolderedPubs) {
      if (!seen.has(p.publicationId)) {
        seen.add(p.publicationId);
        list.push(p);
      }
    }
    return list;
  }, [folders, folderMap, unfolderedPubs]);

  const publicationsForUnread = useMemo(() => {
    const seen = new Set<string>();
    return [...subscribedPublications, ...followingTabPublications].filter(
      (publication) => seen.add(publication.publicationId),
    );
  }, [followingTabPublications, subscribedPublications]);

  const listCreationPublications = useMemo(() => {
    const seen = new Set<string>();
    return publicationsForUnread
      .filter((publication) => {
        if (
          !/^at:\/\/did:[^/]+\/site\.standard\.publication\/[^/?#]+$/.test(publication.publicationId) ||
          seen.has(publication.publicationId)
        ) return false;
        seen.add(publication.publicationId);
        return true;
      })
      .map((publication) => ({
        publicationId: publication.publicationId,
        title: publication.title,
        authorDid: publication.authorDid,
        authorHandle: publication.authorHandle,
      }));
  }, [publicationsForUnread]);

  const unreadCountedAt = useMemo(
    () => unreadCountedAtLookup(
      publicationSidebarProjection?.unreadCountsFreshnessByPublicationId,
      publicationSidebarProjection?.unreadCountsCountedAt
    ),
    [publicationSidebarProjection?.unreadCountsFreshnessByPublicationId, publicationSidebarProjection?.unreadCountsCountedAt]
  );

  const publicationUnreadCounts = useSidebarUnreadController({
    publications: publicationsForUnread,
    unreadCountsByPublicationId: clientHydrated
      ? unreadCountsByPublicationId
      : SERVER_PUBLICATION_UNREAD_COUNTS,
    isEntryRead: clientHydrated ? isEntryRead : undefined,
    pendingEntryReadState: clientHydrated ? pendingEntryReadState : undefined,
    pendingReadPublications: clientHydrated ? pendingReadPublications : undefined,
    entryReadAt: clientHydrated ? entryReadAt : undefined,
    unreadCountedAt,
    readEpoch,
    viewerDid: session?.did,
  });

  const setActiveReadFeedScope =
    useReadSidebarScopeOptional()?.setActiveFeedScope;

  useEffect(() => {
    if (!setActiveReadFeedScope) return;
    if (selectedListUri) {
      const displayName = selectedSkyreaderTitle || readerLists.lists.find(list => list.uri === selectedListUri)?.name || "List";
      setActiveReadFeedScope(previous => previous.gatewayScope === null && previous.displayName === displayName && previous.publications.length === 0 ? previous : { publications: [], gatewayScope: null, displayName });
      return;
    }

    const folderRkey = selectedFolderRkey;
    const folderName = folderRkey
      ? folders.find((folder) => rkeyFromURI(folder.uri) === folderRkey)?.value
          .name
      : undefined;
    const selectedPublication = selectedPubId
      ? allPublicationRows.find(
          (publication) => publication.publicationId === selectedPubId,
        )
      : undefined;
    const next = activeReadFeedScope({
      folderRkey,
      folderName,
      folderPublications: folderRkey ? (folderMap.get(folderRkey) ?? []) : [],
      selectedPublication,
      selectedTopLevelFeed:
        currentFeed === "following" ? "following" : "subscribed",
      subscribedPublications,
      followingPublications: followingTabPublications,
    });

    setActiveReadFeedScope((prev) => {
      if (
        prev.gatewayScope?.kind === next.gatewayScope.kind &&
        prev.displayName === next.displayName &&
        (prev.gatewayScope?.kind !== "publication" ||
          next.gatewayScope.kind !== "publication" ||
          prev.gatewayScope.publicationId === next.gatewayScope.publicationId) &&
        (prev.gatewayScope?.kind !== "folder" ||
          next.gatewayScope.kind !== "folder" ||
          prev.gatewayScope.folderRkey === next.gatewayScope.folderRkey) &&
        prev.publications.length === next.publications.length &&
        prev.publications.every(
          (publication, index) =>
            publication.publicationId ===
            next.publications[index]?.publicationId,
        )
      ) {
        return prev;
      }
      return next;
    });
  }, [
    allPublicationRows,
    folders,
    folderMap,
    followingTabPublications,
    selectedPubId,
    selectedFolderRkey,
    currentFeed,
    selectedListUri,
    readerLists.lists,
    selectedSkyreaderTitle,
    setActiveReadFeedScope,
    subscribedPublications,
  ]);

  const allFolderedPublicationsForBulk = useMemo(() => {
    const seen = new Set<string>();
    const list: DiscoveredPublication[] = [];
    for (const f of folders) {
      const rkey = rkeyFromURI(f.uri);
      for (const p of folderMap.get(rkey) ?? []) {
        if (!seen.has(p.publicationId)) {
          seen.add(p.publicationId);
          list.push(p);
        }
      }
    }
    return list;
  }, [folders, folderMap]);

  const effectiveExpandedKeys = clientHydrated
    ? sidebarExpandedKeys
    : SERVER_SIDEBAR_EXPANDED_KEYS;

  useEffect(() => {
    syncSidebarFolderExpandKeys(folders.map((f) => f.uri));
  }, [folders, syncSidebarFolderExpandKeys]);

  useEffect(() => {
    if (!selectedPubId) return;
    setSelectedFolderUri(null);
  }, [selectedPubId, setSelectedFolderUri]);

  const showFeedCount = (feed: TopLevelFeed) =>
    clientHydrated && feedDisplaysUnreadCount(feedPreferences, feed);
  const subscribedUnread = completeUnreadTotalForPublications(
    subscribedPublications,
    publicationUnreadCounts,
  );
  const followingUnread = completeUnreadTotalForPublications(
    followingTabPublications,
    publicationUnreadCounts,
  );
  const readLaterUnread = savedLinks.filter(
    (row) => !isEntryRead(row.subjectUri) && !row.lastOpenedAt,
  ).length;
  const archiveUnread = archivedLinks.filter(
    (row) => !isEntryRead(row.subjectUri) && !row.lastOpenedAt,
  ).length;
  const displayedReadLaterUnread = showFeedCount("readLater")
    ? usingSemble
      ? (sembleItems.collection?.cardCount ?? sembleItems.items.length)
      : readLaterUnread
    : 0;
  const displayedArchiveUnread = showFeedCount("archive") ? archiveUnread : 0;
  const displayPreferences = clientHydrated ? feedPreferences : DEFAULT_FEED_DISPLAY_PREFERENCES;
  const navigation = sidebarNavigation(displayPreferences);
  const visible = new Set<ReaderNavigationFeed>(navigation.feeds.filter(feed => !isRetiredReaderFeed(feed)));
  if (navigation.social.length) visible.add("social");
  const topics: TopicNavigation | undefined = navigation.topics.length ? {
    items: navigation.topics,
    active: pathname === "/topics" ? navigation.topics.find(topic => topic.id === selectedTopic(searchParams.get("topic")).id)?.id ?? null : null,
    open: id => { setOpenMobile(false); router.push(`/topics?topic=${id}`); },
  } : undefined;

  const openSocialHome = () => {
    if (pathname !== "/social") startSocialNavigationTiming();
    setOpenMobile(false);
    router.push("/social");
  };

  const selectTopLevelFeed = (feed: ReaderNavigationFeed) => {
    if (feed === "social") {
      const first = navigation.social[0];
      if (first?.section === "home") openSocialHome();
      else if (first) { setOpenMobile(false); router.push(first.href); }
      return;
    }
    setSelectedFolderUri(null);
    if (feed === "readLater") {
      router.push("/saved");
      return;
    }
    if (feed === "archive") {
      router.push(usingSemble ? "/saved" : "/archive");
      return;
    }
    if (feed !== "subscribed" && feed !== "following") return;
    setPublicationTab(feed);
    saveReaderFeedSelection(window.localStorage, feed);
    navigateReaderFeed(pathname, feed, href => router.push(href));
  };

  useEffect(() => {
    if (currentFeed === "subscribed" || currentFeed === "following") {
      setPublicationTab(currentFeed);
    }
  }, [currentFeed, setPublicationTab]);

  const publicationsRail = !multiColumn?.isMultiColumnActive && showPublicationsRail && (selectedListUri || (
        currentFeed !== "social")) ? (
        <FloatingChromeSurface className={`${floatingSidebarLayoutClassName} mx-2 flex flex-col self-stretch lg:self-start gap-0 group-data-[collapsible=icon]:overflow-hidden lg:fixed lg:mx-0 lg:bottom-4 lg:right-4 lg:top-[calc(var(--environment-banner-height,0px)+1rem)] lg:z-30 lg:w-60 lg:h-auto lg:max-h-[calc(100svh-var(--environment-banner-height,0px)-2rem)] lg:overflow-y-auto lg:overscroll-contain`}>
          {!selectedListUri && pathname.startsWith("/saved") ? (
            <SavedCategoryFilterSection
              totalCount={savedLinks.length}
              categoryCounts={savedCategoryCounts}
              selectedCategory={selectedSavedCategory}
              onSelectCategory={selectSavedCategory}
            />
          ) : null}
          {readLaterRail ? null : (
            <div className="hidden shrink-0 items-center px-2 pb-2 lg:flex">
              <p className="text-base font-bold text-sidebar-foreground">
                Publications
              </p>
            </div>
          )}
          <SidebarGroup className="p-0">
            {!selectedListUri && !readLaterRail && currentFeed && currentFeed !== "social" ? (
              <AllFeedSidebarButton
                feed={currentFeed}
                isActive={allFeedSelected}
                onSelect={selectTopLevelFeed}
              />
            ) : null}
            <SidebarMenu className="gap-1">
              {isSkyreader && selectedListUri ? (
                <SkyreaderListContents list={selectedSkyreaderGroup ? skyreaderList : undefined} rows={allPublicationRows}
                  selectedId={selectedListUri} selectedPublication={selectedPubId} loading={!hasSidebarSnapshot}
                  onSelectGroup={id => { setOpenMobile(false); router.push(`/read?list=${encodeURIComponent(id)}`); }}
                  onSelectFeed={id => { setOpenMobile(false); router.push(`/read/${encodeURIComponent(id)}?list=${encodeURIComponent(selectedListUri)}`); }} />
              ) : selectedListUri ? (
                <SidebarListPublicationsSection
                  list={selectedList.data}
                  loading={selectedList.isPending}
                  error={selectedList.error instanceof Error ? selectedList.error.message : null}
                  selectedPubId={selectedPubId}
                  onSelectPub={(publicationId) => { setOpenMobile(false); onSelectPub(publicationId); }}
                  onRetry={() => { void selectedList.refetch(); }}
                />
              ) : readLaterRail ? (
                <SavedFeedSourcesSection
                  sources={savedSources}
                  selectedSource={selectedSavedSource}
                  onSelectSource={(sourceKey) => {
                    const params = new URLSearchParams(searchParams.toString());
                    if (sourceKey) params.set("source", sourceKey);
                    else params.delete("source");
                    const basePath = pathname.startsWith("/archive") ? "/archive" : "/saved";
                    const query = params.toString();
                    router.push(query ? `${basePath}?${query}` : basePath);
                  }}
                />
              ) : currentFeed === "subscribed" ? (
                <>
                  <SidebarFoldersSection
                    folders={folders}
                    folderMap={folderMap}
                    foldersListLoading={foldersListLoading}
                    folderPublicationsLoading={folderPublicationsLoading}
                    effectiveExpandedKeys={effectiveExpandedKeys}
                    selectedFolderUri={
                      searchParams.get("folder") ?? selectedFolderUri
                    }
                    selectedPubId={selectedPubId}
                    onSelectPub={onSelectPub}
                    onToggleFolder={toggleSidebarExpandedKey}
                    onSelectFolder={(folderUri, folderRkey) => {
                      setSelectedFolderUri(folderUri);
                      router.push(
                        `/read?folder=${encodeURIComponent(folderRkey)}`,
                      );
                    }}
                    prefsMap={prefsMap}
                    publicationUnreadCounts={publicationUnreadCounts}
                    allFolderedPublicationsForBulk={allFolderedPublicationsForBulk}
                  />
                  <SidebarPublicationsSection
                    publications={unfolderedPubs}
                    publicationUnreadCounts={publicationUnreadCounts}
                    selectedPubId={selectedPubId}
                    onSelectPub={onSelectPub}
                    folders={folders}
                    prefsMap={prefsMap}
                    sidebarTab="subscribed"
                    listLoading={subscribedPublicationsLoading}
                    readBulkScopeName="Publications outside folders"
                  />
                </>
              ) : (
                <SidebarPublicationsSection
                  publications={followingTabPublications}
                  publicationUnreadCounts={publicationUnreadCounts}
                  selectedPubId={selectedPubId}
                  onSelectPub={onSelectPub}
                  folders={folders}
                  prefsMap={prefsMap}
                  sidebarTab="following"
                  listLoading={followingPublicationsLoading}
                  readBulkScopeName="Following"
                  gatewayMarkAllReadScopes={[{ kind: "following" }]}
                />
              )}
            </SidebarMenu>
          </SidebarGroup>
        </FloatingChromeSurface>
        ) : null;

  return (
    <>
    <Sidebar
      variant="floating"
      className="transition-[width]"
    >
      <AppSidebarBrandHeader />

      <SidebarContent className="overflow-y-auto overflow-x-hidden">
        <div className="shrink-0">
          <SidebarLayoutsTab />
          {visible.has("readLater") || visible.has("archive") ? (
          <SidebarGroup className="pb-1">
            <SidebarGroupLabel>
              {usingSemble
                ? configuredReadLater.sembleConnection?.collectionName || "Read Later"
                : "Read Later"}
            </SidebarGroupLabel>
            <SidebarMenu className="gap-0.5">
              {visible.has("readLater") ? <SidebarMenuItem>
                <SidebarMenuButton
                  type="button"
                  tooltip={
                    usingSemble
                      ? configuredReadLater.sembleConnection?.collectionName || "Semble Collection"
                      : "Read Later Links"
                  }
                  isActive={!multiColumn?.isMultiColumnActive && currentFeed === "readLater"}
                  onPointerDown={(event) => {
                    multiColumn?.startSectionDrag(
                      event,
                      "saved",
                      usingSemble
                        ? configuredReadLater.sembleConnection?.collectionName || "Saved"
                        : "Saved",
                    );
                  }}
                  onClick={() => {
                    if (multiColumn?.wasJustDragging()) return;
                    multiColumn?.exitMultiColumn();
                    selectTopLevelFeed("readLater");
                  }}
                  className={readLaterSidebarButtonClassName({
                    usingSemble,
                    count: displayedReadLaterUnread,
                  })}
                >
                  <Bookmark />
                  <span>
                    {usingSemble
                      ? configuredReadLater.sembleConnection?.collectionName || "Saved"
                      : "Saved"}
                  </span>
                  <SidebarCountBadge kind="saved"
                    count={displayedReadLaterUnread}
                  />
                </SidebarMenuButton>
              </SidebarMenuItem> : null}
              {visible.has("archive") ? <SidebarMenuItem>
                <SidebarMenuButton
                  type="button"
                  tooltip="Archived Read Later Links"
                  isActive={!multiColumn?.isMultiColumnActive && currentFeed === "archive"}
                  onPointerDown={(event) => {
                    multiColumn?.startSectionDrag(event, "archive", "Archive");
                  }}
                  onClick={() => {
                    if (multiColumn?.wasJustDragging()) return;
                    multiColumn?.exitMultiColumn();
                    selectTopLevelFeed("archive");
                  }}
                  className={displayedArchiveUnread > 0 ? "relative pr-8" : undefined}
                >
                  <Archive />
                  <span>Archive</span>
                  <SidebarCountBadge kind="saved"
                    count={displayedArchiveUnread}
                  />
                </SidebarMenuButton>
              </SidebarMenuItem> : null}
            </SidebarMenu>
          </SidebarGroup>
          ) : null}
          {visible.has("social") ? <SidebarSocialSection
            destinations={navigation.social}
            notificationCount={navigation.notificationsCount ? socialUnread.notificationCount : 0}
            messageCount={navigation.messagesCount ? socialUnread.messageCount : 0}
            active={currentFeed === "social"}
            activeSection={pathname.split("/")[2] || "home"}
            onNavigate={href => { setOpenMobile(false); router.push(href); }}
            onHome={openSocialHome}
            onHomeIntent={() => { if (pathname !== "/social") router.prefetch("/social"); }}
          /> : null}
          <PublicationTabs
            topics={topics}
            visibleFeeds={visible}
            activeTab={
              currentFeed === "subscribed" || currentFeed === "following"
                ? currentFeed
                : null
            }
            onTabChange={selectTopLevelFeed}
            subscribedUnread={subscribedUnread}
            followingUnread={followingUnread}
            showSubscribedUnreadCount={showFeedCount("subscribed")}
            showFollowingUnreadCount={showFeedCount("following")}
            subscribedPublications={subscribedPublications}
            followingPublications={followingTabPublications}
          />
          <SidebarMediaSection
            showStreams={navigation.streams}
            showMinis={navigation.minis}
            showPodcasts={navigation.podcasts}
            pathname={pathname}
            onNavigate={href => { setOpenMobile(false); router.push(href); }}
          />
          <SidebarToolsSection preferences={displayPreferences} pathname={pathname} onNavigate={href => { setOpenMobile(false); router.push(href); }} />
          {navigation.lists && <SidebarListsSection
            key={session?.did || "signed-out"}
            lists={readerLists.lists}
            skyreaderList={skyreaderList}
            creatorResults={creatorResults}
            selectedUri={selectedListUri}
            loading={readerLists.signedIn && readerLists.query.isPending}
            searching={listsSearching}
            saving={readerLists.saving}
            error={readerLists.error instanceof Error ? readerLists.error.message : readerLists.error ? "Couldn't Load Lists." : null}
            onSelect={uri => { setOpenMobile(false); router.push(`/read?list=${encodeURIComponent(uri)}`); }}
            onSearchCreator={async creator => { const epoch = ++creatorSearchEpoch.current; setListsSearching(true); try { const results = await readerLists.searchCreator(creator); if (viewerDidRef.current === session?.did && epoch === creatorSearchEpoch.current) setCreatorResults(results); } finally { if (epoch === creatorSearchEpoch.current) setListsSearching(false); } }}
            onAdd={async input => { const list = await readerLists.resolveList(input); await readerLists.saveList(list.uri); }}
            onRemove={readerLists.removeList}
            onDelete={async (uri) => {
              const leaveDeletedList = () => {
                if (viewerDidRef.current === session?.did && selectedListUriRef.current === uri) {
                  router.push("/read");
                }
              };
              try {
                await readerLists.deleteList(uri);
              } catch (failure) {
                if ((failure as { originalDeleted?: boolean } | null)?.originalDeleted === true) leaveDeletedList();
                throw failure;
              }
              leaveDeletedList();
            }}
            onCreate={readerLists.createList}
            onResolveCreator={readerLists.resolveCreator}
            publications={listCreationPublications}
            onRefresh={readerLists.refresh}
          />}
        </div>
        {!desktopPublicationRail ? publicationsRail : null}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border/70 px-2 py-3">
        <SidebarMenu className="gap-0.5 px-1">
          {clientHydrated && profileLoading ? (
            <SidebarMenuItem>
              <div className="flex min-w-0 flex-1 items-start gap-2 px-1 py-1">
                <Skeleton className="size-6 shrink-0 rounded-full" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-3 w-full max-w-[12rem]" />
                </div>
              </div>
            </SidebarMenuItem>
          ) : (
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={session ? undefined : "Your Profile"}
                isActive={(pathname === "/me" || pathname.startsWith("/me/")) && pathname !== "/me/settings"}
                render={session ? <SocialProfileLink actor={session.did} href="/me#profile" onClick={() => setOpenMobile(false)} /> : <a href="/me#profile" onClick={() => setOpenMobile(false)} />}
                className="h-auto min-h-0 items-start gap-2 overflow-visible py-1.5 pl-1 whitespace-normal"
              >
                <Avatar
                  src={profile?.avatar}
                  alt={profile?.displayName || profile?.handle || session?.did || "Account"}
                  size={24}
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1 py-px text-left">
                  <p className="line-clamp-2 break-words text-sm font-medium leading-tight">
                    {profile?.displayName?.trim() ||
                      profile?.handle ||
                      session?.did ||
                      "—"}
                  </p>
                  <p className="truncate text-[11px] leading-snug text-muted-foreground">
                    {profile?.handle ?? session?.did ?? ""}
                  </p>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SidebarSettingsLink pathname={pathname} />
          <SidebarMenuItem>
            <FeedbackDialog />
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              type="button"
              tooltip="Log Out"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
            >
              <LogOut />
              <span>{loggingOut ? "Signing Out…" : "Log Out"}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarResizeHandle />
    </Sidebar>
    {desktopPublicationRail ? publicationsRail : null}
    <MobileFeedNavigation
      currentFeed={currentFeed}
      listsActive={!!selectedListUri}
      topics={topics}
      onOpenStreams={navigation.streams ? () => router.push("/media/streams") : undefined}
      streamsActive={pathname === "/media/streams"}
      onOpenMinis={navigation.minis ? () => router.push("/media/minis") : undefined}
      minisActive={pathname === "/media/minis"}
      onOpenPodcasts={navigation.podcasts ? () => router.push("/podcasts") : undefined}
      podcastsActive={pathname === "/podcasts" || pathname.startsWith("/podcasts/")}
      onOpenLists={navigation.lists ? () => setOpenMobile(true) : undefined}
      visibleFeeds={visible}
      onSelect={selectTopLevelFeed}
      readLaterLabel={
        usingSemble
          ? configuredReadLater.sembleConnection?.collectionName || "Saved"
          : "Saved"
      }
    />
    </>
  );
}
