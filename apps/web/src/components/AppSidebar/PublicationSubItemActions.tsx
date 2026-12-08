"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookmarkPlus,
  BookmarkX,
  Check,
  FolderInput,
  FolderPlus,
  RefreshCw,
} from "lucide-react";
import {
  ContextMenuContent,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  useRefreshSkyreaderSubscriptionIcon,
  useSetPublicationFolder,
  useSubscribeToPublication,
  useUnsubscribePublication,
} from "@/hooks/usePublications";
import { useCachedBulkReadActions } from "@/hooks/useCachedBulkReadActions";
import { rkeyFromURI } from "@/lib/pdsClient";
import { standardSiteSubscriptionTargetFromDiscovery } from "@/lib/publicationSubscriptionMatch";
import { subscriptionRecordOptions } from "@/lib/skyreaderSubscriptionScope";
import { isRssPublicationId } from "@/lib/rssFeedCore";
import { ControlledCreateFolderDialog } from "./NewFolderDialog";
import { FolderIconGlyph } from "./FolderIcon";
import type { PublicationSubItemProps } from "./PublicationSubItem";

function notifyMutationFailure(label: string, err: unknown) {
  console.error(err);
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Something went wrong. Try again.";
  window.alert(`${label}: ${message}`);
}

export function PublicationSubItemActions({
  publication,
  folders,
  prefsMap,
  sidebarTab,
  isSelected,
  onHapticSuccess,
}: Pick<
  PublicationSubItemProps,
  "publication" | "folders" | "prefsMap" | "sidebarTab" | "isSelected"
> & {
  onHapticSuccess: () => void;
}) {
  const router = useRouter();
  const [chosenUri, setChosenUri] = useState("");
  const recordOptions = subscriptionRecordOptions(publication);
  const targetUri = recordOptions.find(option => option.uri === chosenUri)?.uri ?? publication.subscriptionPublicationId;
  const target = useMemo(() => ({...publication, subscriptionPublicationId: targetUri}), [publication, targetUri]);
  const setFolder = useSetPublicationFolder();
  const subscribe = useSubscribeToPublication();
  const unsubscribe = useUnsubscribePublication();
  const refreshSkyreaderIcon = useRefreshSkyreaderSubscriptionIcon();
  const [newFolderDialogOpen, setNewFolderDialogOpen] = useState(false);
  const [unsubscribeDialogOpen, setUnsubscribeDialogOpen] = useState(false);
  const [markAllReadDialogOpen, setMarkAllReadDialogOpen] = useState(false);

  const bulkPublicationList = useMemo(() => [publication], [publication]);
  const { bulkDisabled, applyMarkAllRead, applyMarkAllUnread } =
    useCachedBulkReadActions(bulkPublicationList, {
      gatewayScopes: [
        { kind: "publication", publicationId: publication.publicationId },
      ],
    });

  const prefs = prefsMap.get(publication.publicationId);
  const currentFolderId = prefs?.value.folderId ?? null;

  const subscribeTarget = useMemo(
    () => standardSiteSubscriptionTargetFromDiscovery(publication),
    [publication],
  );

  const canRefreshSkyreaderFavicon =
    Boolean(publication.subscriptionPublicationId) &&
    isRssPublicationId(publication.publicationId);

  const busy =
    setFolder.isPending ||
    subscribe.isPending ||
    unsubscribe.isPending ||
    refreshSkyreaderIcon.isPending;

  const assignFolder = useCallback(
    async (folderId: string | null) => {
      try {
        await setFolder.mutateAsync({
          publicationId: publication.publicationId,
          subscriptionUri: targetUri,
          folderName: folders.find(folder => rkeyFromURI(folder.uri) === folderId)?.value.name,
          folderId,
          existingRkey: prefs ? rkeyFromURI(prefs.uri) : undefined,
        });
        onHapticSuccess();
      } catch (e) {
        notifyMutationFailure("Could not move publication", e);
      }
    },
    [setFolder, publication.publicationId, targetUri, folders, prefs, onHapticSuccess],
  );

  const handleSubscribe = useCallback(async () => {
    try {
      await subscribe.mutateAsync({ publication });
      onHapticSuccess();
    } catch (e) {
      notifyMutationFailure("Could not subscribe", e);
    }
  }, [subscribe, publication, onHapticSuccess]);

  const confirmUnsubscribe = useCallback(async () => {
    try {
      await unsubscribe.mutateAsync({ publication: target });
      setUnsubscribeDialogOpen(false);
      if (isSelected && recordOptions.length <= 1) router.replace("/read?feed=subscribed");
      onHapticSuccess();
    } catch (e) {
      notifyMutationFailure("Could not unsubscribe", e);
    }
  }, [isSelected, onHapticSuccess, target, recordOptions.length, router, unsubscribe]);

  const handleRefreshSkyreaderFavicon = useCallback(async () => {
    try {
      await refreshSkyreaderIcon.mutateAsync({ publication: target });
      onHapticSuccess();
    } catch (e) {
      notifyMutationFailure("Could not refresh favicon", e);
    }
  }, [refreshSkyreaderIcon, target, onHapticSuccess]);

  const folderSubmenuLabel = useMemo(() => {
    if (!currentFolderId) return "Move To Folder";
    const match = folders.find((f) => rkeyFromURI(f.uri) === currentFolderId);
    return match ? `In "${match.value.name}"` : "Move To Folder";
  }, [currentFolderId, folders]);

  return (
    <>
      <ContextMenuContent className="min-w-[11rem]">
        {recordOptions.length > 1 && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>Subscription to Edit</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuRadioGroup value={targetUri} onValueChange={setChosenUri}>
                {recordOptions.map(option => <ContextMenuRadioItem key={option.uri} value={option.uri} closeOnClick={false}>{option.label}</ContextMenuRadioItem>)}
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        <ContextMenuItem
          disabled={busy}
          className="gap-2"
          onClick={() => setNewFolderDialogOpen(true)}
        >
          <FolderPlus className="size-4 shrink-0 opacity-70" aria-hidden />
          New Folder…
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuSub>
          <ContextMenuSubTrigger disabled={busy} className="gap-2">
            <FolderInput className="size-4 shrink-0 opacity-70" aria-hidden />
            {folderSubmenuLabel}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="max-h-[min(50vh,280px)] overflow-y-auto">
            <ContextMenuItem
              disabled={busy}
              className="gap-2"
              onClick={() => void assignFolder(null)}
            >
              {currentFolderId === null ? (
                <Check className="size-4 shrink-0 opacity-70" aria-hidden />
              ) : (
                <span className="size-4 shrink-0" aria-hidden />
              )}
              <span className="truncate">All Publications</span>
            </ContextMenuItem>
            {folders.map((f) => {
              const rkey = rkeyFromURI(f.uri);
              const checked = currentFolderId === rkey;
              return (
                <ContextMenuItem
                  key={f.uri}
                  disabled={busy}
                  className="gap-2"
                  onClick={() => void assignFolder(rkey)}
                >
                  {checked ? (
                    <Check className="size-4 shrink-0 opacity-70" aria-hidden />
                  ) : (
                    <span className="size-4 shrink-0" aria-hidden />
                  )}
                  <FolderIconGlyph
                    icon={f.value.icon}
                    iconImage={f.value.iconImage}
                    name={f.value.name}
                    className="size-4"
                  />
                  <span className="truncate">{f.value.name}</span>
                </ContextMenuItem>
              );
            })}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={busy || bulkDisabled}
          className="gap-2"
          onClick={() => setMarkAllReadDialogOpen(true)}
        >
          Mark All As Read
        </ContextMenuItem>
        <ContextMenuItem
          disabled={busy || bulkDisabled}
          className="gap-2"
          onClick={() => {
            applyMarkAllUnread();
            onHapticSuccess();
          }}
        >
          Mark All As Unread
        </ContextMenuItem>
        {sidebarTab === "following" ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={busy || subscribeTarget === null}
              className="gap-2"
              title={
                subscribeTarget === null
                  ? "No Publication Record Or DID Available To Subscribe With."
                  : undefined
              }
              onClick={() => void handleSubscribe()}
            >
              <BookmarkPlus
                className="size-4 shrink-0 opacity-70"
                aria-hidden
              />
              {subscribe.isPending ? "Subscribing…" : "Subscribe"}
            </ContextMenuItem>
          </>
        ) : null}
        {sidebarTab === "subscribed" && canRefreshSkyreaderFavicon ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={busy}
              className="gap-2"
              onClick={() => void handleRefreshSkyreaderFavicon()}
            >
              <RefreshCw className="size-4 shrink-0 opacity-70" aria-hidden />
              {refreshSkyreaderIcon.isPending
                ? "Refreshing…"
                : "Refresh Favicon"}
            </ContextMenuItem>
          </>
        ) : null}
        {sidebarTab === "subscribed" ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              variant="destructive"
              disabled={busy}
              className="gap-2"
              onClick={() => setUnsubscribeDialogOpen(true)}
            >
              <BookmarkX className="size-4 shrink-0 opacity-70" aria-hidden />
              Unsubscribe
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
      <ControlledCreateFolderDialog
        open={newFolderDialogOpen}
        onOpenChange={setNewFolderDialogOpen}
        dialogTitle="New Folder"
        description={`“${publication.title}” moves into this folder when you create it.`}
        submitLabel="Create & Move"
        pendingSubmitLabel="Saving…"
        onCreated={async ({ uri }) => {
          await assignFolder(rkeyFromURI(uri));
        }}
      />
      <Dialog
        open={unsubscribeDialogOpen}
        onOpenChange={setUnsubscribeDialogOpen}
      >
        <DialogContent showCloseButton>
          <DialogHeader>
            <DialogTitle>Unsubscribe?</DialogTitle>
            <DialogDescription>
              {recordOptions.length > 1
                ? `Remove “${publication.title}” from ${recordOptions.find(option => option.uri === targetUri)?.label}?`
                : `Stop receiving entries from “${publication.title}” in Subscribed. You can add this source again later from Add Publication.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setUnsubscribeDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmUnsubscribe()}
            >
              {unsubscribe.isPending ? "Unsubscribing…" : "Unsubscribe"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={markAllReadDialogOpen}
        onOpenChange={setMarkAllReadDialogOpen}
      >
        <DialogContent showCloseButton>
          <DialogHeader>
            <DialogTitle>Mark All As Read?</DialogTitle>
            <DialogDescription>
              This marks every cached article in &quot;{publication.title}&quot;
              as read. Entries that have not been loaded yet stay unchanged
              until you open them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setMarkAllReadDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || bulkDisabled}
              onClick={() => {
                applyMarkAllRead();
                setMarkAllReadDialogOpen(false);
                onHapticSuccess();
              }}
            >
              Mark All As Read
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
