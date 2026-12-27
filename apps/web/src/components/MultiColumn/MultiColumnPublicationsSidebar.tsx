"use client";

import { useEffect, useMemo } from "react";
import { AllFeedSidebarButton } from "@/components/AppSidebar/AllFeedSidebarButton";
import { SidebarFoldersSection } from "@/components/AppSidebar/SidebarFoldersSection";
import { SidebarPublicationsSection } from "@/components/AppSidebar/SidebarPublicationsSection";
import { floatingSidebarClassName } from "@/components/shared/floatingSidebarStyles";
import { SidebarGroup, SidebarMenu } from "@/components/ui/sidebar";
import {
  useSidebarBootstrap,
  useSidebarProjection,
} from "@/contexts/PublicationSidebarContext";
import { useReadState } from "@/contexts/ReadStateContext";
import { useSidebarChrome } from "@/contexts/SidebarChromeContext";
import { useAuth } from "@/hooks/useAuth";
import { useSidebarUnreadController } from "@/hooks/useSidebarUnreadController";
import type { DiscoveredPublication } from "@/lib/atprotoClient";
import { rkeyFromURI } from "@/lib/pdsClient";
import { unreadCountedAtLookup } from "@/lib/unreadCounts";

interface MultiColumnPublicationsSidebarProps {
  feed: "subscribed" | "following";
  selectedPubId: string | null;
  selectedFolderRkey: string | null;
  onSelectAll: () => void;
  onSelectPub: (publicationId: string) => void;
  onSelectFolder: (folderUri: string, folderRkey: string) => void;
}

/**
 * Right companion Publications rail for widened Subscribed and Following
 * columns in the multi-column workspace.
 */
export function MultiColumnPublicationsSidebar({
  feed,
  selectedPubId,
  selectedFolderRkey,
  onSelectAll,
  onSelectPub,
  onSelectFolder,
}: MultiColumnPublicationsSidebarProps) {
  const { session } = useAuth();
  const {
    sidebarExpandedKeys,
    toggleSidebarExpandedKey,
    syncSidebarFolderExpandKeys,
  } = useSidebarChrome();
  const {
    isEntryRead,
    entryReadAt,
    pendingEntryReadState,
    pendingReadPublications,
    readEpoch,
  } = useReadState();
  const {
    folders,
    prefsMap,
    folderMap,
    unfolderedPubs,
    followingTabPublications,
    unreadCountsByPublicationId,
    publicationSidebarProjection,
  } = useSidebarProjection();
  const {
    folderPublicationsLoading,
    foldersListLoading,
    subscribedPublicationsLoading,
    followingPublicationsLoading,
  } = useSidebarBootstrap();

  useEffect(() => {
    syncSidebarFolderExpandKeys(folders.map((folder) => folder.uri));
  }, [folders, syncSidebarFolderExpandKeys]);

  const allFolderedPublicationsForBulk = useMemo(() => {
    const seen = new Set<string>();
    const list: DiscoveredPublication[] = [];
    for (const folder of folders) {
      const rkey = rkeyFromURI(folder.uri);
      for (const pub of folderMap.get(rkey) ?? []) {
        if (!seen.has(pub.publicationId)) {
          seen.add(pub.publicationId);
          list.push(pub);
        }
      }
    }
    return list;
  }, [folders, folderMap]);

  const publicationsForUnread = useMemo(() => {
    const seen = new Set<string>();
    const list =
      feed === "subscribed"
        ? [...allFolderedPublicationsForBulk, ...unfolderedPubs]
        : followingTabPublications;
    return list.filter((pub) => seen.add(pub.publicationId));
  }, [
    allFolderedPublicationsForBulk,
    feed,
    followingTabPublications,
    unfolderedPubs,
  ]);

  const unreadCountedAt = useMemo(
    () =>
      unreadCountedAtLookup(
        publicationSidebarProjection?.unreadCountsFreshnessByPublicationId,
        publicationSidebarProjection?.unreadCountsCountedAt,
      ),
    [
      publicationSidebarProjection?.unreadCountsFreshnessByPublicationId,
      publicationSidebarProjection?.unreadCountsCountedAt,
    ],
  );

  const publicationUnreadCounts = useSidebarUnreadController({
    publications: publicationsForUnread,
    unreadCountsByPublicationId,
    isEntryRead,
    pendingEntryReadState,
    pendingReadPublications,
    entryReadAt,
    unreadCountedAt,
    readEpoch,
    viewerDid: session?.did,
  });

  const selectedFolderUri = useMemo(() => {
    if (!selectedFolderRkey) return null;
    return (
      folders.find((folder) => rkeyFromURI(folder.uri) === selectedFolderRkey)
        ?.uri ?? selectedFolderRkey
    );
  }, [folders, selectedFolderRkey]);

  return (
    <aside
      aria-label="Publications Sidebar"
      className="hidden min-h-0 w-60 shrink-0 overflow-hidden p-3 @[40rem]:flex @[40rem]:flex-col"
    >
      <div
        className={`${floatingSidebarClassName} flex min-h-0 w-full flex-1 flex-col self-stretch overflow-hidden`}
      >
        <h2 className="mb-2 shrink-0 px-2 text-sm font-semibold">
          Publications
        </h2>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <SidebarGroup className="p-0">
            <AllFeedSidebarButton
              feed={feed}
              isActive={!selectedPubId && !selectedFolderRkey}
              onSelect={() => onSelectAll()}
            />
            <SidebarMenu className="gap-1">
              {feed === "subscribed" ? (
                <>
                  <SidebarFoldersSection
                    folders={folders}
                    folderMap={folderMap}
                    foldersListLoading={foldersListLoading}
                    folderPublicationsLoading={folderPublicationsLoading}
                    effectiveExpandedKeys={sidebarExpandedKeys}
                    selectedFolderUri={selectedFolderUri}
                    selectedPubId={selectedPubId}
                    onSelectPub={onSelectPub}
                    onToggleFolder={toggleSidebarExpandedKey}
                    onSelectFolder={onSelectFolder}
                    prefsMap={prefsMap}
                    publicationUnreadCounts={publicationUnreadCounts}
                    allFolderedPublicationsForBulk={
                      allFolderedPublicationsForBulk
                    }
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
        </div>
      </div>
    </aside>
  );
}
