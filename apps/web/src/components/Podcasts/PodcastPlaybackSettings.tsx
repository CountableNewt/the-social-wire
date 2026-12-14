"use client";

import { ChevronDown } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { usePodcastPlayer } from "./PodcastPlayerProvider";

const rates = [50, 75, 80, 100, 120, 125, 150, 175, 200, 250, 300];

export function PodcastPlaybackSettings() {
  const { settings, updateSettings, silenceStatus } = usePodcastPlayer();
  // Another client may have saved a speed between the web presets.
  const options = rates.includes(settings.playbackRate) ? rates : [...rates, settings.playbackRate].sort((a, b) => a - b);
  return <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t pt-3 text-sm">
    <label className="flex items-center gap-2">
      Speed
      <span className="relative">
        <select value={settings.playbackRate} onChange={event => updateSettings({ playbackRate: Number(event.currentTarget.value) })}
          className="h-8 appearance-none rounded-lg border bg-background py-1 pl-3 pr-9 text-sm tabular-nums">
          {options.map(rate => <option key={rate} value={rate}>{rate / 100}×</option>)}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      </span>
    </label>
    <label className="flex items-center gap-2">
      <Switch checked={settings.skipSilence} onCheckedChange={skipSilence => updateSettings({ skipSilence })} />
      Skip Silences
    </label>
    {settings.skipSilence && silenceStatus !== "off" ? <span role="status" className="w-full text-xs text-muted-foreground">
      {silenceStatus === "analyzing" ? "Finding Silences…" : silenceStatus === "unavailable" ? "Download this episode to skip silences."
        : silenceStatus === "unsupported" ? "This browser can’t analyze this episode." : "Skipping Silences"}
    </span> : null}
  </div>;
}
