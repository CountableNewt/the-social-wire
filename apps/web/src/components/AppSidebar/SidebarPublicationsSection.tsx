"use client";

import { memo } from "react";

import { AddPublicationDialog } from "./AddPublicationDialog";
import { CollapsibleSidebarSubSection } from "./CollapsibleSidebarSubSection";
import { PublicationMenuSubEntries } from "./PublicationMenuSubEntries";
import type { PublicationSidebarTab } from "./PublicationSubItem";
import type { DiscoveredPublication } from "@/lib/atprotoClient";
import type {
  FolderRecord,
  PublicationPrefsRecord,
  RepoRecord,
} from "@/lib/pdsClient";
import type { GatewayMarkAllReadScope } from "@/lib/publicationProjectionClient";
import { SidebarMenuSubItem } from "@/components/ui/sidebar";

export type SidebarPublicationsSectionProps = {
  publications: DiscoveredPublication[];
  publicationUnreadCounts: Map<string, number>;
  selectedPubId: string | null;
  onSelectPub: (pubId: string) => void;
  folders: RepoRecord<FolderRecord>[];
  prefsMap: Map<string, RepoRecord<PublicationPrefsRecord>>;
  sidebarTab: PublicationSidebarTab;
  listLoading: boolean;
  readBulkScopeName: string;
  gatewayMarkAllReadScopes?: GatewayMarkAllReadScope[];
};

function SidebarPublicationsSectionInner({
  publications,
  publicationUnreadCounts,
  selectedPubId,
  onSelectPub,
  folders,
  prefsMap,
  sidebarTab,
  listLoading,
  readBulkScopeName,
  gatewayMarkAllReadScopes,
}: SidebarPublicationsSectionProps) {
  const subAriaLabel =
    sidebarTab === "subscribed"
      ? "Subscribed Publications"
      : "Publications From Followed Accounts";

  return (
    <CollapsibleSidebarSubSection
      title="Publications"
      unreadCount={0}
      subAriaLabel={subAriaLabel}
      readBulkPublications={publications}
      readBulkScopeName={readBulkScopeName}
      gatewayMarkAllReadScopes={gatewayMarkAllReadScopes}
    >
      <PublicationMenuSubEntries
        publications={publications}
        publicationUnreadCounts={publicationUnreadCounts}
        selectedPubId={selectedPubId}
        onSelectPub={onSelectPub}
        folders={folders}
        prefsMap={prefsMap}
        sidebarTab={sidebarTab}
        listLoading={listLoading}
      />
      {!listLoading ? (
        <SidebarMenuSubItem className="p-0">
          <AddPublicationDialog />
        </SidebarMenuSubItem>
      ) : null}
    </CollapsibleSidebarSubSection>
  );
}

export const SidebarPublicationsSection = memo(SidebarPublicationsSectionInner);
