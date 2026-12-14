"use client";

import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { EpisodeProps } from "./PodcastEpisodeActions";
import { PodcastEpisodePane } from "./PodcastEpisodePane";

/** Independent of the feed row, which leaves Up Next when playback starts. */
export function PodcastEpisodeDialog({ onClose, ...props }: EpisodeProps & { onClose: () => void }) {
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
      <PodcastEpisodePane {...props} />
    </DialogContent>
  </Dialog>;
}
