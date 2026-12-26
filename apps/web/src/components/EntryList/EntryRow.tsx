"use client";

import { ArticleModerationGate } from "@/components/shared/ArticleModerationGate";
import { memo } from "react";
import { ArticleRowContent } from "./ArticleRowContent";
import { EntryCardActionMenu } from "@/components/EntryList/EntryCardActionMenu";
import { EntryRowActions } from "@/components/EntryList/EntryRowActions";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import type { EntryListItem } from "@/lib/atprotoClient";
import {
  articleListCardHorizontalWrapperClassName,
  articleListRowButtonClassName,
} from "@/lib/articleListCardStyles";
import { useOptionalSidebarPublicationRows } from "@/contexts/PublicationSidebarContext";

interface EntryRowProps {
  entry: EntryListItem;
  isSelected: boolean;
  /** True while the row's destination is being resolved from the PDS after a click. */
  isResolving?: boolean;
  onSelect: (entryId: string, entry?: EntryListItem) => void;
  isRead: boolean;
  readIndicatorsEnabled: boolean;
  onMarkEntryRead: (entryId: string) => void;
  onMarkEntryUnread: (entryId: string) => void;
  publication?: { name: string; faviconUrl?: string };
}

export const EntryRow = memo(function EntryRow({
  entry,
  isSelected,
  isResolving = false,
  onSelect,
  isRead,
  readIndicatorsEnabled,
  onMarkEntryRead,
  onMarkEntryUnread,
  publication: publicationOverride,
}: EntryRowProps) {
  const date = new Date(entry.publishedAt);
  const formattedDate = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year:
      date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });

  const showUnreadChrome = readIndicatorsEnabled && !isRead;
  const allPublicationRows = useOptionalSidebarPublicationRows();
  const sidebarPublication = entry.publicationId
    ? allPublicationRows.find(
        (row) => row.publicationId === entry.publicationId,
      )
    : undefined;
  const publication =
    publicationOverride ??
    (sidebarPublication
      ? {
          name: sidebarPublication.title,
          faviconUrl:
            sidebarPublication.iconUrl ?? sidebarPublication.avatarUrl,
        }
      : undefined);
  const rowButton = (
    <div
      className={cn(
        "group/entry-row relative",
        articleListCardHorizontalWrapperClassName,
      )}
    >
      <div
        role="button"
        tabIndex={0}
        data-at-uri={entry.entryId}
        data-analytics-subject={entry.entryId}
        data-analytics-surface="article-feed"
        aria-busy={isResolving || undefined}
        onClick={() => onSelect(entry.entryId, entry)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onSelect(entry.entryId, entry);
        }}
        className={cn(
          articleListRowButtonClassName({
            isSelected,
            subdued: readIndicatorsEnabled && isRead,
          }),
          isResolving && "opacity-70",
        )}
      >
        <ArticleRowContent
          key={JSON.stringify([entry.thumbnailUrl, entry.thumbnailFallbackUrl])}
          title={entry.title}
          summary={entry.summary}
          thumbnailUrl={entry.thumbnailUrl}
          thumbnailFallbackUrl={entry.thumbnailFallbackUrl}
          publication={publication}
          formattedDate={formattedDate}
          contentLabels={entry.contentLabels}
          showUnreadChrome={showUnreadChrome}
          actions={<EntryCardActionMenu entry={entry} />}
        />
      </div>
    </div>
  );

  return (
    <ArticleModerationGate identity={entry.entryId} contentLabels={entry.contentLabels}>
    <ContextMenu>
      <ContextMenuTrigger className="flex w-full min-w-0 outline-none">
        {rowButton}
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-[11rem]">
        <EntryRowActions
          entry={entry}
          isRead={isRead}
          readIndicatorsEnabled={readIndicatorsEnabled}
          onMarkEntryRead={onMarkEntryRead}
          onMarkEntryUnread={onMarkEntryUnread}
          variant="context"
        />
      </ContextMenuContent>
    </ContextMenu>
    </ArticleModerationGate>
  );
});
