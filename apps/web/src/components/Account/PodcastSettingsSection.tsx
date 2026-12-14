"use client";

import { useAuth } from "@/hooks/useAuth";
import { PodcastOpmlSettings } from "@/components/Podcasts/PodcastOpmlSettings";
import { PodcastPlaybackSettings } from "@/components/Podcasts/PodcastPlaybackSettings";
import { usePodcastPlayer } from "@/components/Podcasts/PodcastPlayerProvider";
import { Button } from "@/components/ui/button";

export function PodcastSettingsSection() {
  const { session } = useAuth();
  const { settingsStatus, retrySettings } = usePodcastPlayer();
  return <>
    <section id="podcasts" className="rounded-2xl border bg-card p-4 shadow-[var(--soft-elevation)]">
      <h3 className="text-sm font-bold">Playback Defaults</h3>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Changes here or in the player apply to the current episode and future episodes. Your personal Space syncs these settings across devices.
      </p>
      <PodcastPlaybackSettings defaults />
      <p className="mt-1 text-xs leading-5 text-muted-foreground">Silence skipping works on downloaded episodes only.</p>
      {settingsStatus === "loading" && <p role="status" className="mt-2 text-xs">Loading playback settings…</p>}
      {settingsStatus === "saving" && <p role="status" className="mt-2 text-xs">Saving playback settings…</p>}
      {(settingsStatus === "unavailable" || settingsStatus === "unsaved") && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <p role="alert">{settingsStatus === "unavailable" ? "Couldn’t load playback settings." : "Changes haven’t synced to your personal Space."}</p>
        <Button type="button" size="sm" variant="outline" onClick={retrySettings}>Retry</Button>
      </div>}
    </section>
    <PodcastOpmlSettings key={session?.did} />
  </>;
}
