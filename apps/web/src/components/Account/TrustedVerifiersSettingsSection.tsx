"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { useSocialVerification } from "@/contexts/SocialVerificationContext";
import { resolveVerifierProfile } from "@/lib/socialVerification";
import { VerificationColorPicker } from "./VerificationColorPicker";
import { Button } from "@/components/ui/button";
import { ActorTypeaheadInput } from "@/components/ActorTypeaheadInput";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { TrustedVerifierRow } from "./TrustedVerifierRow";

const SAVE_TOAST = "trusted-verifiers";

export function TrustedVerifiersSettingsSection() {
  const { preferences, update, available, loading, error: requestError, retry } = useSocialVerification();
  const queryClient = useQueryClient();
  const [actor, setActor] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const lock = useRef(false);
  const change = (action: () => void) => {
    try { action(); toast.close(SAVE_TOAST); } catch (failure) { toast.error("Could Not Save Trusted Verifiers", { id: SAVE_TOAST, description: failure instanceof Error ? failure.message : undefined }); }
  };
  function setColor(did: string, color?: string) {
    change(() => update(previous => {
      const verifierColors = { ...previous.verifierColors };
      if (color) verifierColors[did] = color;
      else delete verifierColors[did];
      return { ...previous, verifierColors };
    }));
  }
  async function add() {
    if (lock.current || !actor.trim()) return;
    lock.current = true; setPending(true); setError(undefined);
    try {
      const profile = await resolveVerifierProfile(actor);
      update(previous => ({ ...previous, trustedVerifierDIDs: [...new Set([...previous.trustedVerifierDIDs, profile.did])] }));
      queryClient.setQueryData(["verificationIssuerProfile", profile.did], profile); setActor("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could Not Resolve That Verifier."); }
    finally { lock.current = false; setPending(false); }
  }
  return <section aria-labelledby="trusted-verifiers-heading" className="border-t p-4 md:p-6">
    <div className="mx-auto flex max-w-2xl flex-col gap-3">
      <h2 id="trusted-verifiers-heading" className="text-sm font-bold">Trusted Verifiers</h2>
      <p className="text-sm text-muted-foreground">Show Bluesky verification badges and trust additional accounts that issue verifications. These settings sync through your private Personal Space when available.</p>
      <div className="flex min-h-12 items-center justify-between gap-4 text-sm font-medium"><span>Bluesky Verification</span><Switch aria-label="Bluesky Verification" checked={preferences.includesBlueskyVerification} disabled={!available || pending} onCheckedChange={checked => change(() => update(previous => ({ ...previous, includesBlueskyVerification: checked })))} /></div>
      <VerificationColorPicker name="Bluesky" color={preferences.verifierColors?.bluesky} disabled={!available || pending} onColor={color => setColor("bluesky", color)} />
      <div className="flex min-h-12 items-center justify-between gap-4 text-sm font-medium">
        <div>
          <span>Verify Jerry</span>
          <p className="font-normal text-muted-foreground">Show Jerry Chen’s verification badge.</p>
        </div>
        <Switch aria-label="Verify Jerry" checked={preferences.verifiesJerry !== false} disabled={!available || pending}
          onCheckedChange={checked => change(() => update(previous => ({ ...previous, verifiesJerry: checked })))} />
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void add(); }}>
        <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
          <label htmlFor="trusted-verifier-actor">Verifier Handle or DID</label>
          <ActorTypeaheadInput
            id="trusted-verifier-actor"
            placeholder="@verifier.example"
            value={actor}
            disabled={!available || pending}
            onValueChange={setActor}
          />
        </div>
        <Button type="submit" variant="outline" disabled={!available || pending || !actor.trim()}>{pending ? "Adding…" : "Add Verifier"}</Button>
        {error ? <p role="alert" className="w-full text-sm text-destructive">{error}</p> : null}
      </form>
      <p className="text-xs text-muted-foreground">Trusting an account displays badges only for its valid verification records. It does not verify that account or change what others see.</p>
      {preferences.trustedVerifierDIDs.length ? <ul className="space-y-2">{preferences.trustedVerifierDIDs.map(did => <TrustedVerifierRow key={did} did={did} disabled={!available || pending} color={preferences.verifierColors?.[did]} onColor={color => setColor(did, color)} onRemove={() => setRemoving(did)} />)}</ul> : <p className="text-sm text-muted-foreground">No Custom Verifiers.</p>}
      {loading ? <p role="status" className="text-xs text-muted-foreground">Loading Custom Verifications…</p> : null}
      {requestError ? <div role="alert" className="text-sm text-destructive">{requestError}<Button variant="outline" size="sm" className="ml-2" onClick={retry}>Retry Verifications</Button></div> : null}
    </div>
    <Dialog open={!!removing} onOpenChange={open => { if (!open) setRemoving(undefined); }}>
      <DialogContent><DialogTitle>Remove Trusted Verifier?</DialogTitle><DialogDescription>Badges issued only by this verifier will no longer appear for you.</DialogDescription><div className="flex gap-2"><Button variant="destructive" onClick={() => change(() => { update(previous => {
        const verifierColors = { ...previous.verifierColors };
        if (removing) delete verifierColors[removing];
        return { ...previous, verifierColors, trustedVerifierDIDs: previous.trustedVerifierDIDs.filter(did => did !== removing) };
      }); setRemoving(undefined); })}>Remove Verifier</Button><DialogClose render={<Button variant="outline" />}>Cancel</DialogClose></div></DialogContent>
    </Dialog>
  </section>;
}
