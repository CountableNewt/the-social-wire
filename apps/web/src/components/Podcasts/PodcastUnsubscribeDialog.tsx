"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { usePodcastLibrary, type LibraryShow } from "@/hooks/usePodcastLibrary";

/** Removing a subscription deletes its Space record; listening history is kept. */
export function PodcastUnsubscribeDialog({ item, onRemoved }: { item: LibraryShow; onRemoved?: () => void }) {
  const { unsubscribe } = usePodcastLibrary();
  const [open, setOpen] = useState(false);
  const title = item.show?.title ?? item.subscription.title;
  return <Dialog open={open} onOpenChange={next => { if (next) unsubscribe.reset(); setOpen(next); }}>
    <DialogTrigger render={<Button variant="outline" size="sm" />}>Unsubscribe</DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Unsubscribe From {title}?</DialogTitle>
        <DialogDescription>The show is removed from your library. Your listening progress is kept.</DialogDescription>
      </DialogHeader>
      {unsubscribe.error ? <p role="alert" className="text-sm text-destructive">{unsubscribe.error.message}</p> : null}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
        <Button type="button" variant="destructive" disabled={unsubscribe.isPending}
          onClick={() => unsubscribe.mutate(item.subscription, { onSuccess: () => { setOpen(false); onRemoved?.(); } })}>Unsubscribe</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
