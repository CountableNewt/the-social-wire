"use client";

import { ChevronDown } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { usePodcastPlayer } from "./PodcastPlayerProvider";

const rates = [50, 75, 80, 100, 120, 125, 150, 175, 200, 250, 300];

export function PodcastPlaybackSettings({ defaults = false }: { defaults?: boolean }) {
  const { settings, updateSettings, silenceStatus, settingsStatus } = usePodcastPlayer();
  // Another client may have saved a speed between the web presets.
  const options = rates.includes(settings.playbackRate) ? rates : [...rates, settings.playbackRate].sort((a, b) => a - b);
  const disabled = defaults && (settingsStatus === "loading" || settingsStatus === "unavailable");
  return <div className={defaults ? "mt-4 flex flex-col gap-3 text-sm" : "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t pt-3 text-sm"}>
    <label className="flex items-center justify-between gap-2">
      {defaults ? "Default Playback Speed" : "Speed"}
      <span className="relative">
        <select disabled={disabled} value={settings.playbackRate} onChange={event => updateSettings({ playbackRate: Number(event.currentTarget.value) })}
          className="h-8 appearance-none rounded-lg border bg-background py-1 pl-3 pr-9 text-sm tabular-nums">
          {options.map(rate => <option key={rate} value={rate}>{rate / 100}×</option>)}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      </span>
    </label>
    <label className={defaults ? "flex flex-row-reverse items-center justify-between gap-2 border-t pt-3" : "flex items-center gap-2"}>
      <Switch disabled={disabled} checked={settings.skipSilence} onCheckedChange={skipSilence => updateSettings({ skipSilence })} />
      {defaults ? "Skip Silences by Default" : "Skip Silences"}
    </label>
    {!defaults && settings.skipSilence && silenceStatus !== "off" ? <span role="status" className="w-full text-xs text-muted-foreground">
      {silenceStatus === "analyzing" ? "Finding Silences…" : silenceStatus === "unavailable" ? "Download this episode to skip silences."
        : silenceStatus === "unsupported" ? "This browser can’t analyze this episode." : "Skipping Silences"}
    </span> : null}
  </div>;
}
