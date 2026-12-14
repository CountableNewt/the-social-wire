"use client";

import { useState } from "react";
import { FilePenLine } from "lucide-react";
import type { AppBskyDraftDefs } from "@atproto/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useSocialDraftList } from "@/hooks/useSocialDraftList";
import { isMissingOAuthScope, SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { SocialDraftRow } from "../SocialDraftRow";

type PickerProps = {
  currentId?: string;
  disabled: boolean;
  onSelect: (draft: AppBskyDraftDefs.DraftView) => Promise<void>;
};

export function SocialDraftPicker({ currentId, disabled, onSelect }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function select(draft: AppBskyDraftDefs.DraftView) {
    if (disabled || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSelect(draft);
      setOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return <Dialog open={open} onOpenChange={value => {
    if (saving) return;
    if (value) setFailed(false);
    setOpen(value);
  }}>
    <DialogTrigger render={<Button type="button" size="sm" variant="ghost" title="Drafts" aria-label="Drafts" disabled={disabled} className="ml-auto rounded-full px-2 text-xs @max-[21rem]/editor:px-1.5" />}>
      <FilePenLine className="size-4 @min-[21rem]/editor:hidden" aria-hidden="true" />
      <span className="@max-[21rem]/editor:hidden">Drafts</span>
    </DialogTrigger>
    <DialogContent className="max-h-[85dvh] overflow-y-auto" showCloseButton={!saving}>
      <DialogTitle>Open Draft</DialogTitle>
      <DialogDescription>Your current edits will be saved before switching drafts.</DialogDescription>
      {saving ? <p role="status">Saving Current Draft…</p> : null}
      {failed ? <p role="alert">Couldn’t save your current draft. Your edits are still in the composer. Close this list to keep editing or try again.</p> : null}
      {open ? <DraftChoices currentId={currentId} disabled={disabled || saving} onSelect={select} /> : null}
    </DialogContent>
  </Dialog>;
}

function DraftChoices({ currentId, disabled, onSelect }: PickerProps) {
  const { list, drafts, recovery, pendingDeletionIds } = useSocialDraftList();
  const choices = drafts.filter(draft => draft.id !== currentId && !pendingDeletionIds.has(draft.id));
  const scopeError = isMissingOAuthScope(list.error) || list.error?.message === SCOPE_RECOVERY_MESSAGE;
  if (recovery.error) return <div role="alert">Pending draft deletions could not be restored. <Button variant="outline" onClick={() => void recovery.refetch()}>Retry Recovery</Button></div>;
  if (list.isPending || recovery.isPending) return <p role="status">Loading drafts…</p>;
  return <>
    {list.error ? <div role="alert">{scopeError ? SCOPE_RECOVERY_MESSAGE : "Drafts could not be loaded."} <Button variant="outline" onClick={() => void (list.isFetchNextPageError ? list.fetchNextPage() : list.refetch())}>Retry</Button></div> : null}
    {!list.error && !choices.length && !list.hasNextPage ? <p className="text-sm text-muted-foreground">No Other Drafts</p> : null}
    {choices.map(draft => <SocialDraftRow key={draft.id} draft={draft} disabled={disabled} onOpen={() => void onSelect(draft)} />)}
    {list.hasNextPage ? <Button variant="outline" disabled={disabled || list.isFetching} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? "Loading More…" : "Load More"}</Button> : null}
  </>;
}
