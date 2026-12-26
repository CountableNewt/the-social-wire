"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";
import type { LiveEvent } from "@/lib/livePosts/livePostTypes";
import { liveTimestampSettings, validateLiveTimestampSettings, type LiveTimestampSettings } from "@/lib/livePosts/livePostTimestamp";
import { LivePostTimestampFields } from "./LivePostTimestampFields";

export function LivePostTimestampSettings({ event, pending, now, onSave }: { event: LiveEvent; pending: boolean; now: string; onSave: (event: LiveEvent, settings: LiveTimestampSettings) => Promise<unknown> }) {
  const [settings, setSettings] = useState(() => liveTimestampSettings(event));
  const [error, setError] = useState<string>();
  async function save() {
    setError(undefined);
    try { validateLiveTimestampSettings(settings); await onSave(event, settings); toast.success("Timestamp Settings Saved", { id: `timestamp-settings-${event.uri}` }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Timestamp settings could not be saved."); }
  }
  return <details className="mb-4 rounded-xl border p-3"><summary className="cursor-pointer text-sm font-medium">Timestamp Settings</summary>
    <form className="mt-3 space-y-3" onSubmit={submit => { submit.preventDefault(); void save(); }}>
      <LivePostTimestampFields value={settings} onChange={setSettings} disabled={pending} now={now} />
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <Button type="submit" variant="outline" disabled={pending}>Save Timestamp Settings</Button>
    </form>
  </details>;
}
