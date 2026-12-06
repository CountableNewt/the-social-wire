"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { permissionApprovalErrorMessage } from "@/lib/permissionApprovalError";

type Props = { open: boolean; onOpenChange: (open: boolean) => void; onSignIn: () => Promise<void> };
export function OAuthScopeRecoveryDialog({ open, onOpenChange, onSignIn }: Props) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // AuthProvider mounts this dialog on each request, resetting state on open.
  const signIn = async () => {
    setPending(true);
    setFailure(null);
    try { await onSignIn(); } catch (error) { setPending(false); setFailure(permissionApprovalErrorMessage(error)); }
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      <DialogHeader><DialogTitle>Allow Account Permissions</DialogTitle><DialogDescription>{SCOPE_RECOVERY_MESSAGE} Your current account remains signed in until you choose to continue.</DialogDescription></DialogHeader>
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      <DialogFooter><DialogClose render={<Button variant="outline" disabled={pending} />}>Cancel</DialogClose><Button disabled={pending} onClick={() => void signIn()}>{pending ? "Opening Permission Approval…" : "Allow Account Permissions"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
