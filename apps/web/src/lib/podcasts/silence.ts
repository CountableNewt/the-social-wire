/** Matches the native analyzer: -35 dB, 0.35 s minimum pause, 0.10 s speech-edge padding. */
export const SILENCE_THRESHOLD_DB = -35;
export const MINIMUM_SILENCE_SECONDS = 0.35;
export const SILENCE_EDGE_PADDING_SECONDS = 0.1;
const WINDOW_SECONDS = 0.05;

export type SilenceInterval = { start: number; end: number };

/** Accumulates mono RMS windows from decoded PCM and reports skippable pauses. */
export class SilenceDetector {
  private readonly threshold = Math.pow(10, SILENCE_THRESHOLD_DB / 20);
  private readonly intervals: SilenceInterval[] = [];
  private silentSince: number | null = null;
  private windowSum = 0;
  private windowFrames = 0;
  private windowStart = 0;
  private sampleRate = 0;

  /** `channels` are planar Float32 PCM blocks that start at `timestamp` seconds. */
  push(channels: Float32Array[], sampleRate: number, timestamp: number) {
    if (!channels.length || sampleRate <= 0) return;
    const windowEnd = this.windowStart + this.windowFrames / (this.sampleRate || sampleRate);
    if (this.windowFrames && Math.abs(timestamp - windowEnd) > 0.5) this.closeWindow();
    if (!this.windowFrames) this.windowStart = timestamp;
    this.sampleRate = sampleRate;
    const size = Math.max(1, Math.round(sampleRate * WINDOW_SECONDS));
    const frames = channels[0]!.length;
    for (let frame = 0; frame < frames; frame++) {
      let sample = 0;
      for (const channel of channels) sample += channel[frame] ?? 0;
      sample /= channels.length;
      this.windowSum += sample * sample;
      if (++this.windowFrames >= size) {
        const next = this.windowStart + this.windowFrames / sampleRate;
        this.closeWindow();
        this.windowStart = next;
      }
    }
  }

  private closeWindow() {
    if (!this.windowFrames) return;
    const rms = Math.sqrt(this.windowSum / this.windowFrames);
    if (rms < this.threshold) this.silentSince ??= this.windowStart;
    else if (this.silentSince !== null) {
      const start = this.silentSince + SILENCE_EDGE_PADDING_SECONDS, end = this.windowStart - SILENCE_EDGE_PADDING_SECONDS;
      if (this.windowStart - this.silentSince >= MINIMUM_SILENCE_SECONDS && end > start) this.intervals.push({ start, end });
      this.silentSince = null;
    }
    this.windowSum = 0;
    this.windowFrames = 0;
  }

  /** Trailing silence at the end of an episode is left for the player to finish naturally. */
  finish(): SilenceInterval[] {
    this.closeWindow();
    this.silentSince = null;
    return this.intervals.slice();
  }
}

/** The interval containing `time`, if any, using binary search over sorted intervals. */
export function silenceAt(intervals: readonly SilenceInterval[], time: number): SilenceInterval | undefined {
  let low = 0, high = intervals.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const interval = intervals[middle]!;
    if (time < interval.start) high = middle - 1;
    else if (time >= interval.end) low = middle + 1;
    else return interval;
  }
  return undefined;
}

/** Decodes a downloaded episode on this device and finds skippable pauses. */
export async function analyzeSilence(audio: Blob, options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {}): Promise<SilenceInterval[]> {
  const engine = await import("mediabunny");
  const input = new engine.Input({ source: new engine.BlobSource(audio, { maxCacheSize: 16 * 1024 * 1024 }), formats: engine.ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !await track.canDecode()) throw new Error("This Browser Cannot Decode This Episode.");
    const duration = await input.computeDuration();
    const detector = new SilenceDetector();
    const sink = new engine.AudioBufferSink(track);
    for await (const { buffer, timestamp } of sink.buffers()) {
      options.signal?.throwIfAborted();
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
      detector.push(channels, buffer.sampleRate, timestamp);
      if (duration > 0) options.onProgress?.(Math.min(1, (timestamp + buffer.duration) / duration));
    }
    return detector.finish();
  } finally { input.dispose(); }
}
