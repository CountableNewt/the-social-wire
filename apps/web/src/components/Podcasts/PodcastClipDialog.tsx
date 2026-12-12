"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Scissors } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/useAuth";
import { fetchTranscript } from "@/lib/podcasts/catalogClient";
import { encodeClipAudio, encodeClipVideo, loadClipAudio, MAX_CLIP_SECONDS, validateClipRange } from "@/lib/podcasts/clipRender";
import { clipShareUrl, publishPodcastClip } from "@/lib/podcasts/publishClip";
import { formatPodcastTime, parsePodcastTime } from "@/lib/podcasts/time";
import type { PodcastEpisode, PodcastShow, PodcastTranscriptCue } from "@/lib/podcasts/types";

type Props = {
  episode: PodcastEpisode;
  show: Pick<PodcastShow, "id" | "title" | "artworkUrl" | "feedUrl" | "visibility">;
  currentTime: number;
  duration: number;
};

/** Renders a clip on this device and publishes it to the viewer's repository. */
export function PodcastClipDialog({ episode, show, currentTime, duration }: Props) {
  const { getOAuthSession, session } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [postToBluesky, setPostToBluesky] = useState(false);
  const [preview, setPreview] = useState<{ url: string; audio: Blob; buffer: AudioBuffer; key: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [published, setPublished] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const descriptionId = useId();

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const onOpenChange = (next: boolean) => {
    if (next) {
      // Reset on open: start thirty seconds before the playhead, ending at it.
      const endAt = Math.max(Math.min(currentTime, duration || currentTime), 30);
      setStart(formatPodcastTime(Math.max(0, endAt - 30)));
      setEnd(formatPodcastTime(endAt));
      setTitle(""); setText(""); setPostToBluesky(false); setPreview(null);
      setStatus(null); setError(null); setPublished(null); setBusy(false);
    } else abort.current?.abort();
    setOpen(next);
  };

  const range = () => {
    const startSeconds = parsePodcastTime(start), endSeconds = parsePodcastTime(end);
    if (startSeconds === null || endSeconds === null) return { error: "Use Times Like 12:30 Or 1:02:03." };
    const invalid = validateClipRange({ startSeconds, endSeconds }, duration || episode.durationSeconds);
    return invalid ? { error: invalid } : { startSeconds, endSeconds };
  };

  const render = async () => {
    const oauth = getOAuthSession();
    const selected = range();
    if (!oauth || !session || "error" in selected) { setError("error" in selected ? selected.error! : "Sign In To Create Clips."); return null; }
    const key = `${selected.startSeconds}-${selected.endSeconds}`;
    if (preview?.key === key) return { ...preview, ...selected };
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy(true); setError(null); setStatus("Preparing Audio…");
    try {
      const buffer = await loadClipAudio(oauth, session.did, episode, selected, duration || episode.durationSeconds || selected.endSeconds, abort.current.signal);
      setStatus("Encoding Clip…");
      const audio = await encodeClipAudio(buffer);
      const next = { url: URL.createObjectURL(audio), audio, buffer, key };
      setPreview(next);
      setStatus(null);
      return { ...next, ...selected };
    } catch (failure) {
      if (!abort.current.signal.aborted) setError(failure instanceof Error ? failure.message : "The Clip Could Not Be Prepared.");
      setStatus(null);
      return null;
    } finally { setBusy(false); }
  };

  const publish = async () => {
    const oauth = getOAuthSession();
    if (!oauth || !session) return;
    const rendered = await render();
    if (!rendered) return;
    setBusy(true); setError(null);
    try {
      let cues: PodcastTranscriptCue[] = [];
      const source = episode.transcripts.find(item => /json|vtt|srt|subrip/i.test(item.type));
      if (source) cues = (await fetchTranscript(oauth, source.url, source.type).catch(() => ({ cues: [] as PodcastTranscriptCue[] }))).cues;
      const within = cues.filter(cue => cue.startSeconds >= rendered.startSeconds && cue.startSeconds < rendered.endSeconds);
      let video: Blob | undefined;
      if (postToBluesky) {
        setStatus("Rendering Video…");
        video = await encodeClipVideo(rendered.buffer, {
          showTitle: show.title, episodeTitle: episode.title, clipTitle: title.trim() || episode.title,
          artworkUrl: episode.artworkUrl ?? show.artworkUrl, cues: within, clipStartSeconds: rendered.startSeconds,
        }, fraction => setStatus(`Rendering Video… ${Math.round(fraction * 100)}%`));
      }
      const result = await publishPodcastClip({
        session: oauth, episode, show, startSeconds: rendered.startSeconds, endSeconds: rendered.endSeconds,
        title: title.trim() || episode.title, text, transcript: within.map(cue => cue.text), audio: rendered.audio, video,
        onProgress: setStatus,
      });
      setPublished(clipShareUrl(window.location.origin, session.did, result.rkey));
      setStatus(null);
      void queryClient.invalidateQueries({ queryKey: ["podcasts", session.did, "clips"] });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The Clip Could Not Be Published.");
      setStatus(null);
    } finally { setBusy(false); }
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogTrigger render={<Button variant="outline" size="sm" />}><Scissors aria-hidden="true" />Create Clip</DialogTrigger>
    <DialogContent aria-describedby={descriptionId}>
      <DialogHeader>
        <DialogTitle>Create Clip</DialogTitle>
        <DialogDescription id={descriptionId}>
          Clips are made on this device and published to your account. They can be up to {MAX_CLIP_SECONDS / 60} minutes long.
        </DialogDescription>
      </DialogHeader>
      {published ? <div className="flex flex-col gap-2 text-sm">
        <p role="status">Your Clip Is Published.</p>
        <a href={published} className="break-all font-medium underline underline-offset-4" target="_blank" rel="noreferrer">{published}</a>
      </div> : <form className="flex flex-col gap-3" onSubmit={event => { event.preventDefault(); void publish(); }}>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${descriptionId}-start`}>Start</Label>
            <Input id={`${descriptionId}-start`} value={start} inputMode="numeric" onChange={event => { setStart(event.currentTarget.value); setPreview(null); }} />
            <Button type="button" variant="ghost" size="xs" onClick={() => { setStart(formatPodcastTime(currentTime)); setPreview(null); }}>Use Current Time</Button>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${descriptionId}-end`}>End</Label>
            <Input id={`${descriptionId}-end`} value={end} inputMode="numeric" onChange={event => { setEnd(event.currentTarget.value); setPreview(null); }} />
            <Button type="button" variant="ghost" size="xs" onClick={() => { setEnd(formatPodcastTime(currentTime)); setPreview(null); }}>Use Current Time</Button>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${descriptionId}-title`}>Title</Label>
          <Input id={`${descriptionId}-title`} value={title} maxLength={300} placeholder={episode.title} onChange={event => setTitle(event.currentTarget.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${descriptionId}-text`}>Note</Label>
          <textarea id={`${descriptionId}-text`} value={text} maxLength={3000} rows={3} onChange={event => setText(event.currentTarget.value)}
            className="min-h-16 rounded-xl border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/45" />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${descriptionId}-bluesky`}>Also Post To Bluesky As A Video</Label>
          <Switch id={`${descriptionId}-bluesky`} checked={postToBluesky} onCheckedChange={setPostToBluesky} />
        </div>
        {preview ? <audio controls src={preview.url} className="w-full" aria-label="Clip Preview" /> : null}
        {status ? <p role="status" className="text-sm text-muted-foreground">{status}</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void render()}>Preview</Button>
          <Button type="submit" disabled={busy}>Publish Clip</Button>
        </DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
}
