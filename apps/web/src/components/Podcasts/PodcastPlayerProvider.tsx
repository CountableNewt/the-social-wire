"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";
import { cachedEpisode, rememberEpisodes } from "@/lib/podcasts/episodeCache";
import { getDownload } from "@/lib/podcasts/downloads";
import { analyzeSilence, silenceAt, type SilenceInterval } from "@/lib/podcasts/silence";
import {
  DEFAULT_PODCAST_SETTINGS, MAX_PODCAST_QUEUE, readPodcastProgress, readPodcastSettings, writePodcastProgress, writePodcastSettings,
} from "@/lib/podcasts/spaceState";
import type { PodcastEpisode, PodcastQueueItem, PodcastSettingsRecord } from "@/lib/podcasts/types";
import { podcastProgressQueryKey } from "@/hooks/usePodcastLibrary";

const SAVE_INTERVAL_MS = 15_000;
const COMPLETE_REMAINING_SECONDS = 30;

export type NowPlaying = { episode: PodcastEpisode; showTitle: string; artworkUrl?: string };

type PodcastPlayer = {
  nowPlaying: NowPlaying | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  settings: PodcastSettingsRecord;
  silenceStatus: "off" | "analyzing" | "active" | "unavailable";
  queue: PodcastQueueItem[];
  play: (episode: PodcastEpisode, show: { title: string; artworkUrl?: string }) => Promise<void>;
  toggle: () => void;
  seek: (seconds: number) => void;
  skip: (deltaSeconds: number) => void;
  updateSettings: (change: Partial<Omit<PodcastSettingsRecord, "$type" | "updatedAt" | "queue">>) => void;
  enqueue: (episode: PodcastEpisode, showTitle?: string) => void;
  dequeue: (episodeId: string) => void;
  queuedEpisode: (episodeId: string) => PodcastEpisode | undefined;
  queuedShowTitle: (episodeId: string) => string | undefined;
  playQueued: (episodeId: string) => Promise<void>;
};

const Context = createContext<PodcastPlayer | null>(null);

export function usePodcastPlayer(): PodcastPlayer {
  const player = useContext(Context);
  if (!player) throw new Error("usePodcastPlayer requires PodcastPlayerProvider.");
  return player;
}

export function useOptionalPodcastPlayer(): PodcastPlayer | null { return useContext(Context); }

/** One audio element for the whole app, so playback survives navigation. */
export function PodcastPlayerProvider({ children }: { children: React.ReactNode }) {
  if (!podcastsEnabled()) return <>{children}</>;
  return <EnabledPodcastPlayer>{children}</EnabledPodcastPlayer>;
}

function EnabledPodcastPlayer({ children }: { children: React.ReactNode }) {
  const { session, getOAuthSession } = useAuth();
  const viewerDid = session?.did ?? null;
  const queryClient = useQueryClient();
  const audio = useRef<HTMLAudioElement | null>(null);
  const objectUrl = useRef<string | null>(null);
  const lastSaved = useRef(0);
  const silence = useRef<SilenceInterval[]>([]);
  const silenceCache = useRef(new Map<string, SilenceInterval[]>());
  const [nowPlaying, setNowPlaying] = useState<NowPlaying | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [settings, setSettings] = useState<PodcastSettingsRecord>({ ...DEFAULT_PODCAST_SETTINGS, updatedAt: new Date(0).toISOString() });
  const [silenceStatus, setSilenceStatus] = useState<PodcastPlayer["silenceStatus"]>("off");
  // Event handlers read the latest values through refs; they are written only
  // alongside their state updates, never during render.
  const settingsRef = useRef(settings);
  const nowPlayingRef = useRef(nowPlaying);
  const applySettings = useCallback((next: PodcastSettingsRecord) => { settingsRef.current = next; setSettings(next); }, []);
  const applyNowPlaying = useCallback((next: NowPlaying | null) => { nowPlayingRef.current = next; setNowPlaying(next); }, []);

  useEffect(() => {
    const oauth = getOAuthSession();
    if (!viewerDid || !oauth) return;
    let cancelled = false;
    readPodcastSettings(oauth).then(value => { if (!cancelled) applySettings(value); }, () => undefined);
    return () => { cancelled = true; };
  }, [viewerDid, getOAuthSession, applySettings]);

  useEffect(() => { if (audio.current) audio.current.playbackRate = settings.playbackRate / 100; }, [settings.playbackRate, nowPlaying]);

  const persistSettings = useCallback((next: PodcastSettingsRecord) => {
    applySettings(next);
    const oauth = getOAuthSession();
    if (oauth) void writePodcastSettings(oauth, next).catch(() => undefined);
  }, [applySettings, getOAuthSession]);

  const saveProgress = useCallback(async (completed = false) => {
    const element = audio.current, current = nowPlayingRef.current, oauth = getOAuthSession();
    if (!element || !current || !oauth || !Number.isFinite(element.currentTime)) return;
    lastSaved.current = Date.now();
    const total = Number.isFinite(element.duration) ? element.duration : current.episode.durationSeconds;
    const done = completed || (!!total && total - element.currentTime < COMPLETE_REMAINING_SECONDS && element.currentTime > 60);
    try {
      const saved = await writePodcastProgress(oauth, {
        episodeId: current.episode.id, showId: current.episode.showId, positionMs: done ? 0 : element.currentTime * 1000,
        ...(total ? { durationMs: total * 1000 } : {}), completed: done,
      });
      queryClient.setQueryData(podcastProgressQueryKey(oauth.did), (rows: Map<string, typeof saved> | undefined) => new Map(rows ?? []).set(saved.episodeId, saved));
    } catch { /* progress is best effort; the next save retries */ }
  }, [getOAuthSession, queryClient]);

  const prepareSilence = useCallback(async (episode: PodcastEpisode) => {
    silence.current = [];
    if (!settingsRef.current.skipSilence) { setSilenceStatus("off"); return; }
    const cached = silenceCache.current.get(episode.id);
    if (cached) { silence.current = cached; setSilenceStatus("active"); return; }
    const download = viewerDid ? await getDownload(viewerDid, episode.id) : undefined;
    if (!download) { setSilenceStatus("unavailable"); return; }
    setSilenceStatus("analyzing");
    try {
      const intervals = await analyzeSilence(download.audio);
      silenceCache.current.set(episode.id, intervals);
      if (nowPlayingRef.current?.episode.id === episode.id) { silence.current = intervals; setSilenceStatus("active"); }
    } catch { setSilenceStatus("unavailable"); }
  }, [viewerDid]);

  const play = useCallback(async (episode: PodcastEpisode, show: { title: string; artworkUrl?: string }) => {
    const element = audio.current;
    if (!element) return;
    if (nowPlayingRef.current?.episode.id === episode.id) { void element.play(); return; }
    if (nowPlayingRef.current) await saveProgress();
    if (viewerDid) rememberEpisodes(viewerDid, [episode], show.title);
    if (objectUrl.current) { URL.revokeObjectURL(objectUrl.current); objectUrl.current = null; }
    const download = viewerDid ? await getDownload(viewerDid, episode.id) : undefined;
    if (download) objectUrl.current = URL.createObjectURL(download.audio);
    applyNowPlaying({ episode, showTitle: show.title, artworkUrl: episode.artworkUrl ?? show.artworkUrl });
    element.src = objectUrl.current ?? episode.audioUrl;
    element.playbackRate = settingsRef.current.playbackRate / 100;
    const oauth = getOAuthSession();
    const progress = oauth ? await readPodcastProgress(oauth, episode.id).catch(() => null) : null;
    if (progress && !progress.completed && progress.positionMs > 5_000) element.currentTime = progress.positionMs / 1000;
    void prepareSilence(episode);
    await element.play().catch(() => undefined);
  }, [applyNowPlaying, getOAuthSession, prepareSilence, saveProgress, viewerDid]);

  const queuedEpisode = useCallback((episodeId: string) => viewerDid ? cachedEpisode(viewerDid, episodeId)?.episode : undefined, [viewerDid]);
  const queuedShowTitle = useCallback((episodeId: string) => viewerDid ? cachedEpisode(viewerDid, episodeId)?.showTitle : undefined, [viewerDid]);

  const playQueued = useCallback(async (episodeId: string) => {
    const episode = queuedEpisode(episodeId);
    if (!episode) return;
    persistSettings({ ...settingsRef.current, queue: settingsRef.current.queue.filter(item => item.episodeId !== episodeId) });
    await play(episode, { title: queuedShowTitle(episodeId) ?? "", artworkUrl: episode.showArtworkUrl });
  }, [persistSettings, play, queuedEpisode, queuedShowTitle]);

  const playNext = useCallback(async () => {
    const next = settingsRef.current.queue.find(item => queuedEpisode(item.episodeId));
    if (next) await playQueued(next.episodeId);
  }, [playQueued, queuedEpisode]);

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    let frame = 0;
    let reported = element.currentTime;
    const tick = () => {
      if (settingsRef.current.skipSilence && silence.current.length) {
        const gap = silenceAt(silence.current, element.currentTime);
        if (gap) element.currentTime = gap.end;
      }
      // Report four times a second; per-frame state would re-render every consumer.
      if (Math.abs(element.currentTime - reported) >= 0.25) { reported = element.currentTime; setCurrentTime(reported); }
      if (Date.now() - lastSaved.current > SAVE_INTERVAL_MS) void saveProgress();
      frame = requestAnimationFrame(tick);
    };
    const onPlay = () => { setPlaying(true); cancelAnimationFrame(frame); frame = requestAnimationFrame(tick); };
    const onPause = () => { setPlaying(false); cancelAnimationFrame(frame); setCurrentTime(element.currentTime); void saveProgress(); };
    const onEnded = () => { setPlaying(false); cancelAnimationFrame(frame); void saveProgress(true).then(playNext); };
    const onDuration = () => setDuration(Number.isFinite(element.duration) ? element.duration : 0);
    const onSeeked = () => setCurrentTime(element.currentTime);
    element.addEventListener("play", onPlay);
    element.addEventListener("pause", onPause);
    element.addEventListener("ended", onEnded);
    element.addEventListener("durationchange", onDuration);
    element.addEventListener("seeked", onSeeked);
    const onHide = () => { if (document.visibilityState === "hidden" && !element.paused) void saveProgress(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("play", onPlay);
      element.removeEventListener("pause", onPause);
      element.removeEventListener("ended", onEnded);
      element.removeEventListener("durationchange", onDuration);
      element.removeEventListener("seeked", onSeeked);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [playNext, saveProgress]);

  const seek = useCallback((seconds: number) => {
    const element = audio.current;
    if (!element || !Number.isFinite(seconds)) return;
    element.currentTime = Math.max(0, Math.min(seconds, Number.isFinite(element.duration) ? element.duration : seconds));
  }, []);
  const skip = useCallback((delta: number) => { if (audio.current) seek(audio.current.currentTime + delta); }, [seek]);
  const toggle = useCallback(() => {
    const element = audio.current;
    if (!element || !nowPlayingRef.current) return;
    if (element.paused) void element.play(); else element.pause();
  }, []);

  useEffect(() => {
    if (!("mediaSession" in navigator) || !nowPlaying) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: nowPlaying.episode.title, artist: nowPlaying.showTitle,
      artwork: nowPlaying.artworkUrl ? [{ src: nowPlaying.artworkUrl, sizes: "512x512" }] : [],
    });
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => void audio.current?.play()], ["pause", () => audio.current?.pause()],
      ["seekbackward", () => skip(-(settingsRef.current.skipBackSeconds ?? 15))],
      ["seekforward", () => skip(settingsRef.current.skipForwardSeconds ?? 30)],
      ["seekto", details => { if (details.seekTime !== undefined) seek(details.seekTime); }],
      ["nexttrack", () => void playNext()],
    ];
    for (const [action, handler] of handlers) { try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* unsupported action */ } }
    return () => { for (const [action] of handlers) { try { navigator.mediaSession.setActionHandler(action, null); } catch { /* unsupported action */ } } };
  }, [nowPlaying, playNext, seek, skip]);

  useEffect(() => () => { if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); }, []);
  useEffect(() => {
    // A different account must never inherit the previous viewer's playback.
    if (!viewerDid && audio.current) { audio.current.pause(); audio.current.removeAttribute("src"); applyNowPlaying(null); }
  }, [applyNowPlaying, viewerDid]);

  const updateSettings = useCallback<PodcastPlayer["updateSettings"]>(change => {
    const next = { ...settingsRef.current, ...change };
    persistSettings(next);
    if ("skipSilence" in change && nowPlayingRef.current) void prepareSilence(nowPlayingRef.current.episode);
  }, [persistSettings, prepareSilence]);

  const enqueue = useCallback((episode: PodcastEpisode, showTitle?: string) => {
    if (viewerDid) rememberEpisodes(viewerDid, [episode], showTitle);
    const queue = settingsRef.current.queue.filter(item => item.episodeId !== episode.id);
    persistSettings({ ...settingsRef.current, queue: [...queue, { episodeId: episode.id, showId: episode.showId }].slice(-MAX_PODCAST_QUEUE) });
  }, [persistSettings, viewerDid]);
  const dequeue = useCallback((episodeId: string) => {
    persistSettings({ ...settingsRef.current, queue: settingsRef.current.queue.filter(item => item.episodeId !== episodeId) });
  }, [persistSettings]);

  const value = useMemo<PodcastPlayer>(() => ({
    nowPlaying, playing, currentTime, duration, settings, silenceStatus, queue: settings.queue,
    play, toggle, seek, skip, updateSettings, enqueue, dequeue, queuedEpisode, queuedShowTitle, playQueued,
  }), [nowPlaying, playing, currentTime, duration, settings, silenceStatus, play, toggle, seek, skip, updateSettings, enqueue, dequeue, queuedEpisode, queuedShowTitle, playQueued]);

  return <Context.Provider value={value}>
    {children}
    <audio ref={audio} preload="metadata" className="hidden" aria-hidden="true" />
  </Context.Provider>;
}
