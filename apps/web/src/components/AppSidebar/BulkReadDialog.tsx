"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { useCachedBulkReadActions } from "@/hooks/useCachedBulkReadActions";

type BulkReadDialogProps = {
  action: "read" | "unread";
  scopeName: string;
  actions: ReturnType<typeof useCachedBulkReadActions>;
  disabled?: boolean;
  onClose: () => void;
  onSuccess?: () => void;
};

export function BulkReadDialog({ action, scopeName, actions, disabled, onClose, onSuccess }: BulkReadDialogProps) {
  const [failed, setFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const pending = submitting || actions.isMarkingRead;
  const label = action === "unread" ? "Mark All As Unread" : "Mark All As Read";

  async function confirm() {
    if (inFlight.current || pending || disabled || actions.bulkDisabled) return;
    inFlight.current = true;
    setSubmitting(true);
    setFailed(false);
    let accepted = false;
    try {
      accepted = await (action === "unread" ? actions.applyMarkAllUnread() : actions.applyMarkAllRead());
    } catch {
      // Keep the dialog open for retry if the action rejects before returning a result.
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
    if (!accepted) {
      setFailed(true);
      return;
    }
    onClose();
    onSuccess?.();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>{label}?</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            This marks every article in {scopeName} as {action}, including articles you haven’t loaded.
            {action === "unread" && " Large feeds may take a while to sync if your PDS limits requests."}
          </DialogDescription>
        </DialogHeader>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            {actions.error || `Couldn’t mark all articles as ${action}. Please try again.`}
          </p>
        )}
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" disabled={pending} />}>
            Cancel
          </DialogClose>
          <Button type="button" disabled={disabled || actions.bulkDisabled || pending} aria-busy={pending} onClick={confirm}>
            {pending ? "Marking…" : label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
