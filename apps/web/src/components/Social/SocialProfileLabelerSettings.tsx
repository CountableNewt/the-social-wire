"use client";

import { useEffect, useState } from "react";
import { SocialLabelList } from "@/components/Account/SocialLabelList";
import { Button } from "@/components/ui/button";
import { useSocialModerationSettings } from "@/hooks/useSocialModerationSettings";
import { socialErrorMessage } from "@/lib/blueskySocialClient";

export function SocialProfileLabelerSettings({ did }: { did: string }) {
  const { settings, lookup, change } = useSocialModerationSettings();
  const [confirming, setConfirming] = useState(false);
  const data = settings.isError ? undefined : settings.data;
  const active = data?.labelers.find(item => item.did === did);
  const preview = lookup.data?.did === did ? lookup.data : undefined;
  const service = active ?? preview;
  const busy = change.isPending || settings.isFetching;
  const { mutate: loadPreview, isIdle } = lookup;

  useEffect(() => {
    if (data && !active && isIdle) loadPreview(did);
  }, [active, data, did, isIdle, loadPreview]);

  if (settings.isError || (!active && lookup.isError)) {
    return <div role="alert" className="mx-auto max-w-2xl p-4">
      <p>{socialErrorMessage(settings.error ?? lookup.error)}</p>
      <Button variant="outline" onClick={() => settings.isError ? void settings.refetch() : loadPreview(did)}>Retry</Button>
    </div>;
  }
  if (!data || !service) return <p role="status" className="p-4 text-center">Loading labels…</p>;

  return <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Labeler Settings</h3>
      {!active ? <Button disabled={busy} onClick={() => change.mutate({ type: "subscribe", did })}>Subscribe</Button>
        : active.mandatory ? <span className="text-sm text-muted-foreground">Required</span>
        : confirming ? <div role="group" aria-label="Confirm Labeler Removal" className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
          <Button variant="destructive" disabled={busy} onClick={() => change.mutate({ type: "unsubscribe", did }, { onSuccess: () => setConfirming(false) })}>Confirm Removal</Button>
        </div>
        : <Button variant="outline" disabled={busy} onClick={() => setConfirming(true)}>Unsubscribe</Button>}
    </div>
    {change.error ? <p role="alert">{socialErrorMessage(change.error)}</p> : null}
    {!active ? <p className="text-sm text-muted-foreground">Subscribe to customize these labels.</p> : null}
    {active?.unavailable ? <Button variant="outline" disabled={busy} onClick={() => void settings.refetch()}>Retry Loading Labels</Button>
      : service.definitions.length ? <SocialLabelList labeler={service} moderation={data.moderation} busy={busy || !active} pending={change.isPending ? change.variables : undefined} onChange={change.mutate} />
      : <p>This labeler has no configurable labels.</p>}
  </div>;
}
