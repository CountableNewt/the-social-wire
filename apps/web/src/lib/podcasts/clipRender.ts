import type { OAuthSession } from "@atproto/oauth-client-browser";
import { fetchClipSource } from "./catalogClient";
import { getDownload } from "./downloads";
import type { PodcastEpisode, PodcastTranscriptCue } from "./types";

export const MAX_CLIP_SECONDS = 600;
export const MIN_CLIP_SECONDS = 1;
const VIDEO_SIZE = 720;

export class ClipEncodingUnsupportedError extends Error {
  constructor() {
    super("This Browser Cannot Encode Podcast Clips. Try A Current Chrome, Edge Or Safari, Or Use The iOS App.");
    this.name = "ClipEncodingUnsupportedError";
  }
}

export type ClipRange = { startSeconds: number; endSeconds: number };

export function validateClipRange({ startSeconds, endSeconds }: ClipRange, durationSeconds?: number): string | null {
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0) return "Choose A Valid Start Time.";
  const length = endSeconds - startSeconds;
  if (length < MIN_CLIP_SECONDS) return "Clips Must Be At Least One Second Long.";
  if (length > MAX_CLIP_SECONDS) return "Clips Can Be At Most Ten Minutes Long.";
  if (durationSeconds && endSeconds > durationSeconds + 0.5) return "The Clip Ends After The Episode.";
  return null;
}

function concatBuffers(parts: AudioBuffer[], start: number, end: number, partStarts: number[]): AudioBuffer {
  const sampleRate = parts[0]!.sampleRate;
  const channels = Math.min(2, Math.max(...parts.map(part => part.numberOfChannels)));
  const length = Math.max(1, Math.round((end - start) * sampleRate));
  const output = new AudioBuffer({ length, numberOfChannels: channels, sampleRate });
  parts.forEach((part, index) => {
    const offset = Math.round((partStarts[index]! - start) * sampleRate);
    for (let channel = 0; channel < channels; channel++) {
      const source = part.getChannelData(Math.min(channel, part.numberOfChannels - 1));
      const from = Math.max(0, -offset), to = Math.min(source.length, length - offset);
      if (to > from) output.copyToChannel(source.subarray(from, to), channel, offset + from);
    }
  });
  return output;
}

/** Decoded PCM for exactly the clip window, from a local download when present, else a bounded MP3 slice. */
export async function loadClipAudio(session: OAuthSession, viewerDid: string, episode: PodcastEpisode, range: ClipRange, durationSeconds: number, signal?: AbortSignal): Promise<AudioBuffer> {
  const download = await getDownload(viewerDid, episode.id);
  if (download) {
    const engine = await import("mediabunny");
    const input = new engine.Input({ source: new engine.BlobSource(download.audio), formats: engine.ALL_FORMATS });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track || !await track.canDecode()) throw new ClipEncodingUnsupportedError();
      const parts: AudioBuffer[] = [], starts: number[] = [];
      for await (const { buffer, timestamp } of new engine.AudioBufferSink(track).buffers(range.startSeconds, range.endSeconds)) {
        signal?.throwIfAborted();
        parts.push(buffer); starts.push(timestamp);
      }
      if (!parts.length) throw new Error("The Clip Range Has No Audio.");
      return concatBuffers(parts, range.startSeconds, range.endSeconds, starts);
    } finally { input.dispose(); }
  }
  const { audio, offsetSeconds } = await fetchClipSource(session, episode, range.startSeconds, range.endSeconds, durationSeconds, signal);
  const context = new OfflineAudioContext(2, 1, 48_000);
  const decoded = await context.decodeAudioData(await audio.arrayBuffer());
  signal?.throwIfAborted();
  return concatBuffers([decoded], range.startSeconds, range.endSeconds, [offsetSeconds]);
}

async function encodingEngine() {
  const engine = await import("mediabunny");
  if (!await engine.canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48_000, quality: new engine.Quality(128_000) })) throw new ClipEncodingUnsupportedError();
  return engine;
}

/** AAC in MP4 (`audio/mp4`), the format published in the clip record. */
export async function encodeClipAudio(buffer: AudioBuffer): Promise<Blob> {
  const engine = await encodingEngine();
  const target = new engine.BufferTarget();
  const output = new engine.Output({ format: new engine.Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const source = new engine.AudioBufferSource({ codec: "aac", quality: new engine.Quality(128_000) });
  output.addAudioTrack(source);
  await output.start();
  await source.add(buffer);
  await output.finalize();
  if (!target.buffer) throw new ClipEncodingUnsupportedError();
  return new Blob([target.buffer], { type: "audio/mp4" });
}

export type ClipCard = { showTitle: string; episodeTitle: string; clipTitle: string; artworkUrl?: string; cues?: PodcastTranscriptCue[]; clipStartSeconds: number };

async function loadArtwork(url?: string): Promise<HTMLImageElement | null> {
  if (!url) return null;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.decoding = "async";
  image.src = url;
  // Artwork without CORS would taint the canvas and block encoding; fall back to a plain card.
  return image.decode().then(() => image, () => null);
}

function wrap(context: CanvasRenderingContext2D, text: string, width: number, lines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const result: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (context.measureText(next).width <= width || !line) line = next;
    else { result.push(line); line = word; if (result.length === lines) break; }
  }
  if (result.length < lines && line) result.push(line);
  if (result.length === lines && words.join(" ") !== result.join(" ")) result[lines - 1] = `${result[lines - 1]!.replace(/\s+\S*$/, "")}…`;
  return result;
}

function captionAt(cues: PodcastTranscriptCue[] | undefined, time: number): string {
  if (!cues?.length) return "";
  const cue = cues.findLast(item => item.startSeconds <= time && (item.endSeconds === undefined || time < item.endSeconds));
  return cue?.text ?? "";
}

/** A square H.264 MP4 of the artwork, titles and captions over the clip audio, for Bluesky video posts. */
export async function encodeClipVideo(buffer: AudioBuffer, card: ClipCard, onProgress?: (fraction: number) => void): Promise<Blob> {
  const engine = await encodingEngine();
  const quality = new engine.Quality(900_000);
  if (!await engine.canEncodeVideo("avc", { width: VIDEO_SIZE, height: VIDEO_SIZE, quality })) throw new ClipEncodingUnsupportedError();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = VIDEO_SIZE;
  const context = canvas.getContext("2d");
  if (!context) throw new ClipEncodingUnsupportedError();
  const artwork = await loadArtwork(card.artworkUrl);
  const draw = (time: number) => {
    context.fillStyle = "#111318";
    context.fillRect(0, 0, VIDEO_SIZE, VIDEO_SIZE);
    if (artwork) context.drawImage(artwork, 48, 48, 240, 240);
    context.fillStyle = "#f5f5f7";
    context.font = "600 30px system-ui, sans-serif";
    wrap(context, card.showTitle, artwork ? 370 : 624, 3).forEach((line, index) => context.fillText(line, artwork ? 310 : 48, 92 + index * 38));
    context.fillStyle = "#b8bcc6";
    context.font = "24px system-ui, sans-serif";
    wrap(context, card.episodeTitle, artwork ? 370 : 624, 3).forEach((line, index) => context.fillText(line, artwork ? 310 : 48, 220 + index * 32));
    context.fillStyle = "#f5f5f7";
    context.font = "600 34px system-ui, sans-serif";
    wrap(context, card.clipTitle, 624, 2).forEach((line, index) => context.fillText(line, 48, 360 + index * 44));
    const caption = captionAt(card.cues, card.clipStartSeconds + time);
    if (caption) {
      context.fillStyle = "#e6e7eb";
      context.font = "28px system-ui, sans-serif";
      wrap(context, caption, 624, 4).forEach((line, index) => context.fillText(line, 48, 500 + index * 38));
    }
    const progress = buffer.duration > 0 ? time / buffer.duration : 0;
    context.fillStyle = "#30333b";
    context.fillRect(48, 670, 624, 6);
    context.fillStyle = "#4f8cff";
    context.fillRect(48, 670, 624 * Math.min(1, progress), 6);
  };
  const target = new engine.BufferTarget();
  const output = new engine.Output({ format: new engine.Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const video = new engine.CanvasSource(canvas, { codec: "avc", quality, keyFrameInterval: 5 });
  const audio = new engine.AudioBufferSource({ codec: "aac", quality: new engine.Quality(128_000) });
  output.addVideoTrack(video, { frameRate: 1 });
  output.addAudioTrack(audio);
  await output.start();
  const audioDone = audio.add(buffer);
  for (let time = 0; time < buffer.duration; time += 1) {
    draw(time);
    await video.add(time, Math.min(1, buffer.duration - time));
    onProgress?.(Math.min(0.99, time / buffer.duration));
  }
  await audioDone;
  await output.finalize();
  onProgress?.(1);
  if (!target.buffer) throw new ClipEncodingUnsupportedError();
  return new Blob([target.buffer], { type: "video/mp4" });
}
