"use client";

import { lazy, Suspense, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";
import { cachedEpisode, rememberEpisodes } from "@/lib/podcasts/episodeCache";
import { usePodcastSilence } from "@/hooks/usePodcastSilence";
import { getDownload, podcastDownloadQueryKey } from "@/lib/podcasts/downloads";
import { silenceAt, type SilenceInterval } from "@/lib/podcasts/silence";
import {
  DEFAULT_PODCAST_SETTINGS, MAX_PODCAST_QUEUE, readPodcastProgress, readPodcastSettings, writePodcastProgress, writePodcastSettings,
} from "@/lib/podcasts/spaceState";
import type { PodcastEpisode, PodcastQueueItem, PodcastSettingsRecord, PodcastShow } from "@/lib/podcasts/types";
import { podcastProgressQueryKey } from "@/hooks/usePodcastLibrary";

const PodcastFloatingPlayer = lazy(() => import("./PodcastFloatingPlayer"));
type PlaybackShow = Pick<PodcastShow, "title" | "artworkUrl" | "feedUrl" | "visibility">;

const SAVE_INTERVAL_MS = 15_000;
const COMPLETE_REMAINING_SECONDS = 30;

export type NowPlaying = { episode: PodcastEpisode; show: PlaybackShow; showTitle: string; artworkUrl?: string };

type PodcastPlayer = {
  nowPlaying: NowPlaying | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  settings: PodcastSettingsRecord;
  silenceStatus: ReturnType<typeof usePodcastSilence>["status"];
  queue: PodcastQueueItem[];
  play: (episode: PodcastEpisode, show: PlaybackShow, startSeconds?: number) => Promise<void>;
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
  const playRequest = useRef<symbol | null>(null);
  const settingsWrite = useRef(Promise.resolve());
  const [nowPlaying, setNowPlaying] = useState<NowPlaying | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [settings, setSettings] = useState<PodcastSettingsRecord>({ ...DEFAULT_PODCAST_SETTINGS, updatedAt: new Date(0).toISOString() });
  const { status: silenceStatus, intervals } = usePodcastSilence(viewerDid ?? "", nowPlaying?.episode.id ?? "", settings.skipSilence);
  useEffect(() => { silence.current = intervals ?? []; }, [intervals]);
  // Event handlers read the latest values through refs; they are written only
  // alongside their state updates, never during render.
  const settingsRef = useRef(settings);
  const nowPlayingRef = useRef(nowPlaying);
  const applySettings = useCallback((next: PodcastSettingsRecord) => { settingsRef.current = next; setSettings(next); }, []);
  const applyNowPlaying = useCallback((next: NowPlaying | null) => { nowPlayingRef.current = next; setNowPlaying(next); }, []);

  useEffect(() => {
    const oauth = getOAuthSession();
    if (!viewerDid || oauth?.did !== viewerDid) return;
    let cancelled = false;
    const initial = settingsRef.current;
    readPodcastSettings(oauth).then(value => {
      if (!cancelled && initial === settingsRef.current) applySettings(value);
    }, () => undefined);
    return () => { cancelled = true; };
  }, [viewerDid, getOAuthSession, applySettings]);

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    element.defaultPlaybackRate = settings.playbackRate / 100;
    element.playbackRate = element.defaultPlaybackRate;
  }, [settings.playbackRate]);

  const persistSettings = useCallback((next: PodcastSettingsRecord) => {
    applySettings(next);
    const oauth = getOAuthSession();
    if (oauth) {
      // A queue change and a speed change share one record. Preserve edit order.
      settingsWrite.current = settingsWrite.current.then(async () => {
        if (getOAuthSession() === oauth) await writePodcastSettings(oauth, next);
      }).catch(() => undefined);
    }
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

  const play = useCallback(async (episode: PodcastEpisode, show: PlaybackShow, startSeconds?: number) => {
    const element = audio.current;
    if (!element) return;
    const request = Symbol();
    playRequest.current = request;
    const active = () => request === playRequest.current && element === audio.current;
    if (nowPlayingRef.current?.episode.id !== episode.id) {
      if (nowPlayingRef.current) void saveProgress();
      const oauth = getOAuthSession();
      const [download, progress] = await Promise.all([
        viewerDid ? getDownload(viewerDid, episode.id) : undefined,
        oauth && startSeconds === undefined ? readPodcastProgress(oauth, episode.id).catch(() => null) : null,
      ]);
      if (!active()) return;
      if (viewerDid) {
        rememberEpisodes(viewerDid, [episode], show.title);
        queryClient.setQueryData(podcastDownloadQueryKey(viewerDid, episode.id), !!download);
      }
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = download ? URL.createObjectURL(download.audio) : null;
      silence.current = [];
      applyNowPlaying({ episode, show, showTitle: show.title, artworkUrl: episode.artworkUrl ?? show.artworkUrl });
      element.src = objectUrl.current ?? episode.audioUrl;
      element.playbackRate = settingsRef.current.playbackRate / 100;
      setDuration(0);
      setCurrentTime(0);
      if (progress && !progress.completed && progress.positionMs > 5_000) startSeconds = progress.positionMs / 1000;
    }
    if (startSeconds !== undefined && Number.isFinite(startSeconds)) element.currentTime = Math.max(0, startSeconds);
    try { await element.play(); } catch { return; }
    if (!active()) return;
    const current = settingsRef.current;
    if (current.queue.some(item => item.episodeId === episode.id)) {
      persistSettings({ ...current, queue: current.queue.filter(item => item.episodeId !== episode.id) });
    }
  }, [applyNowPlaying, getOAuthSession, persistSettings, queryClient, saveProgress, viewerDid]);

  const queuedEpisode = useCallback((episodeId: string) => viewerDid ? cachedEpisode(viewerDid, episodeId)?.episode : undefined, [viewerDid]);
  const queuedShowTitle = useCallback((episodeId: string) => viewerDid ? cachedEpisode(viewerDid, episodeId)?.showTitle : undefined, [viewerDid]);

  const playQueued = useCallback(async (episodeId: string) => {
    const episode = queuedEpisode(episodeId);
    if (!episode) return;
    await play(episode, { title: queuedShowTitle(episodeId) ?? "", artworkUrl: episode.showArtworkUrl });
  }, [play, queuedEpisode, queuedShowTitle]);

  const playNext = useCallback(async () => {
    const next = settingsRef.current.queue.find(item => queuedEpisode(item.episodeId));
    if (next) await playQueued(next.episodeId);
  }, [playQueued, queuedEpisode]);

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    let frame = 0;
    let reported = element.currentTime;
    const report = () => {
      if (!element.seeking && settingsRef.current.skipSilence && silence.current.length) {
        const gap = silenceAt(silence.current, element.currentTime);
        if (gap) element.currentTime = gap.end;
      }
      // Report four times a second; per-frame state would re-render every consumer.
      if (Math.abs(element.currentTime - reported) >= 0.25) { reported = element.currentTime; setCurrentTime(reported); }
      if (Date.now() - lastSaved.current > SAVE_INTERVAL_MS) void saveProgress();
    };
    const tick = () => {
      report();
      frame = requestAnimationFrame(tick);
    };
    // Background tabs suspend animation frames, but audio keeps playing.
    const onTimeUpdate = () => { if (document.hidden && !element.paused) report(); };
    const onPlay = () => { setPlaying(true); cancelAnimationFrame(frame); frame = requestAnimationFrame(tick); };
    const onPause = () => { setPlaying(false); cancelAnimationFrame(frame); setCurrentTime(element.currentTime); void saveProgress(); };
    const onEnded = () => {
      setPlaying(false);
      cancelAnimationFrame(frame);
      const request = playRequest.current;
      void saveProgress(true).then(() => {
        if (request === playRequest.current && element.ended) return playNext();
      });
    };
    const onDuration = () => setDuration(Number.isFinite(element.duration) ? element.duration : 0);
    const onSeeked = () => setCurrentTime(element.currentTime);
    element.addEventListener("play", onPlay);
    element.addEventListener("timeupdate", onTimeUpdate);
    element.addEventListener("pause", onPause);
    element.addEventListener("ended", onEnded);
    element.addEventListener("durationchange", onDuration);
    element.addEventListener("seeked", onSeeked);
    const onHide = () => { if (document.visibilityState === "hidden" && !element.paused) void saveProgress(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("play", onPlay);
      element.removeEventListener("timeupdate", onTimeUpdate);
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
    if (element.paused) void element.play().catch(() => undefined); else element.pause();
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

  const resetPlayback = useCallback((element: HTMLAudioElement | null) => {
    playRequest.current = null;
    applyNowPlaying(null);
    if (element?.hasAttribute("src")) {
      if (!element.paused) element.pause();
      element.removeAttribute("src");
      element.load();
    }
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }, [applyNowPlaying]);

  useEffect(() => {
    const element = audio.current;
    return () => {
      resetPlayback(element);
      applySettings({ ...DEFAULT_PODCAST_SETTINGS, updatedAt: new Date(0).toISOString() });
    };
  }, [resetPlayback, applySettings, viewerDid]);

  function closePlayer() {
    void saveProgress();
    resetPlayback(audio.current);
  }

  const updateSettings = useCallback<PodcastPlayer["updateSettings"]>(change => {
    const next = { ...settingsRef.current, ...change };
    persistSettings(next);
  }, [persistSettings]);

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
    {viewerDid && nowPlaying && <Suspense fallback={null}>
      <PodcastFloatingPlayer viewerDid={viewerDid} current={nowPlaying} onClose={closePlayer} />
    </Suspense>}
    <audio ref={audio} preload="metadata" className="hidden" aria-hidden="true" />
  </Context.Provider>;
}
