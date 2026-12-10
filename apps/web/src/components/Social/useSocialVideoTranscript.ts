"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export interface VideoTranscriptCue {
  start: number;
  end: number;
  text: string;
}

export function useSocialVideoTranscript(
  videoRef: RefObject<HTMLVideoElement | null>,
  src: string,
  attempt: number,
  transcriptOpen: boolean,
) {
  const [track, setTrack] = useState<TextTrack | null>(null);
  const trackRef = useRef<TextTrack | null>(null);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [cues, setCues] = useState<VideoTranscriptCue[]>([]);

  useEffect(() => {
    const video = videoRef.current;
    const tracks = video?.textTracks;
    function selectTrack() {
      const candidates = Array.from(tracks ?? []).filter(
        candidate => candidate.kind === "captions" || candidate.kind === "subtitles",
      );
      const selected = candidates.find(candidate => candidate.mode === "showing")
        ?? candidates.find(candidate => candidate.mode === "hidden")
        ?? candidates[0] ?? null;
      trackRef.current = selected;
      setTrack(selected);
      setCaptionsEnabled(selected?.mode === "showing");
    }

    selectTrack();
    for (const event of ["addtrack", "removetrack", "change"]) tracks?.addEventListener?.(event, selectTrack);
    video?.addEventListener("loadedmetadata", selectTrack);
    return () => {
      for (const event of ["addtrack", "removetrack", "change"]) tracks?.removeEventListener?.(event, selectTrack);
      video?.removeEventListener("loadedmetadata", selectTrack);
    };
  }, [videoRef, src, attempt]);

  useEffect(() => {
    const selected = trackRef.current;
    if (!selected || !transcriptOpen) return;
    // Hidden tracks load cues without drawing captions over the video.
    if (selected.mode === "disabled") selected.mode = "hidden";
    const video = videoRef.current;
    let previousLength = -1;
    let previousFirst: TextTrackCue | undefined;
    let previousLast: TextTrackCue | undefined;
    function updateCues() {
      const list = selected?.cues;
      const length = list?.length ?? 0;
      const first = list?.[0];
      const last = list?.[length - 1];
      if (length === previousLength && first === previousFirst && last === previousLast) return;
      previousLength = length;
      previousFirst = first;
      previousLast = last;
      const lines: VideoTranscriptCue[] = [];
      for (const cue of Array.from(list ?? [])) {
        if (!("text" in cue) || typeof cue.text !== "string") continue;
        const text = (typeof (cue as VTTCue).getCueAsHTML === "function"
          ? (cue as VTTCue).getCueAsHTML().textContent
          : cue.text)?.trim();
        if (text) lines.push({ start: cue.startTime, end: cue.endTime, text });
      }
      setCues(lines);
    }
    updateCues();
    selected.addEventListener("cuechange", updateCues);
    // HLS can append cues outside the active interval without firing cuechange.
    video?.addEventListener("load", updateCues, true);
    video?.addEventListener("progress", updateCues);
    video?.addEventListener("timeupdate", updateCues);
    return () => {
      selected.removeEventListener("cuechange", updateCues);
      video?.removeEventListener("load", updateCues, true);
      video?.removeEventListener("progress", updateCues);
      video?.removeEventListener("timeupdate", updateCues);
      if (selected.mode === "hidden") selected.mode = "disabled";
    };
  }, [track, transcriptOpen, videoRef]);

  const toggleCaptions = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const enable = track.mode !== "showing";
    track.mode = enable ? "showing" : transcriptOpen ? "hidden" : "disabled";
    setCaptionsEnabled(enable);
  }, [transcriptOpen]);

  return { available: track !== null, captionsEnabled, toggleCaptions, cues: track && transcriptOpen ? cues : [] };
}
