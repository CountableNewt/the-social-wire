"use client";

import { Maximize2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SocialVideoControls } from "@/components/Social/SocialVideoControls";
import { useSocialVideoSource } from "@/components/Social/useSocialVideoSource";
import { bindVideoMediaSession } from "@/components/Social/videoMediaSession";
import { Button } from "@/components/ui/button";
import {
  HOSTED_STREAMPLACE,
  streamplacePublicUrl,
} from "@/lib/livestream/streamplaceNode";
import type { StreamChannel } from "./StreamPlayerProvider";
import { StreamDuration } from "./StreamDuration";
import { StreamViewerChat } from "./StreamViewerChat";
import styles from "./StreamViewer.module.css";

export function StreamViewer({
  channel,
  mini,
  onToggleMini,
  onClose,
}: {
  channel: StreamChannel;
  mini: boolean;
  onToggleMini: () => void;
  onClose: () => void;
}) {
  const frame = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const releaseSession = useRef<() => void>(() => {});
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [chatOpen, setChatOpen] = useState(true);
  const [theater, setTheater] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [touchOverlay, setTouchOverlay] = useState(false);
  const [notice, setNotice] = useState("");
  const node = channel.node ?? HOSTED_STREAMPLACE;
  const actor = channel.did ?? channel.handle;
  const src = streamplacePublicUrl(
    node,
    `/xrpc/place.stream.playback.getLivePlaylist?${new URLSearchParams({ streamer: actor })}`,
  );
  const source = useSocialVideoSource(video, src);
  const startedAt = channel.startedAt;

  useEffect(() => {
    const onFullscreen = () =>
      setFullscreen(document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", onFullscreen);
    frame.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      releaseSession.current();
    };
  }, []);
  useEffect(() => {
    if (mini && document.fullscreenElement === frame.current) {
      void document
        .exitFullscreen()
        .catch(() => setNotice("Exit fullscreen to use the mini player."));
    }
  }, [mini]);
  useEffect(() => {
    if (!touchOverlay) return;
    const timer = window.setTimeout(() => setTouchOverlay(false), 3500);
    return () => window.clearTimeout(timer);
  }, [touchOverlay]);

  function toggleMini() {
    frame.current?.focus({ preventScroll: true });
    onToggleMini();
  }
  function togglePlay() {
    const media = video.current;
    if (!media) return;
    if (media.paused)
      void media.play().catch(() => setNotice("Playback could not start."));
    else media.pause();
  }
  function toggleMute() {
    const media = video.current;
    if (!media) return;
    if (media.volume === 0) {
      media.volume = 1;
      media.muted = false;
    } else media.muted = !media.muted;
  }
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === frame.current)
        await document.exitFullscreen();
      else await frame.current?.requestFullscreen();
    } catch {
      setNotice("Fullscreen is unavailable.");
    }
  }

  return (
    <section
      ref={frame}
      tabIndex={-1}
      aria-label={mini ? "Stream Mini Player" : "Stream Player"}
      data-mini={mini}
      data-theater={theater && !mini}
      data-chat-open={chatOpen && !mini}
      data-touch-overlay={touchOverlay}
      className={styles.viewer}
      onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        if (
          event.defaultPrevented ||
          event.repeat ||
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          target.closest("input, textarea, select, [contenteditable=true]")
        )
          return;
        const key = event.key.toLowerCase();
        if (key === " " && !target.closest("button, a")) togglePlay();
        else if (key === "m") toggleMute();
        else if (key === "t" && !mini) setChatOpen((open) => !open);
        else if (key === "f" && !mini && document.fullscreenEnabled)
          void toggleFullscreen();
        else if (key === "escape" && !fullscreen && !mini) toggleMini();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {!mini && (
        <header className="flex shrink-0 items-center gap-3 border-b px-4 py-2">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold">{channel.title}</h2>
            <a
              className="text-xs text-muted-foreground hover:underline"
              href={`${node}/${encodeURIComponent(channel.handle)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              @{channel.handle}
            </a>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close Player"
            onClick={onClose}
          >
            <X />
          </Button>
        </header>
      )}
      <div className={styles.stage}>
        <div
          className={styles.screen}
          onClick={(event) => {
            if (mini && !(event.target as HTMLElement).closest("button, a"))
              setTouchOverlay((value) => !value);
          }}
        >
          <video
            ref={video}
            autoPlay
            playsInline
            aria-label={channel.title}
            poster={channel.poster}
            className="absolute inset-0 block h-full w-full object-contain"
            onClick={() => {
              if (!mini) togglePlay();
            }}
            onPlay={(event) => {
              setNotice("");
              setPlaying(true);
              releaseSession.current();
              releaseSession.current = bindVideoMediaSession(
                event.currentTarget,
                channel.title,
                channel.handle,
              );
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onVolumeChange={(event) => {
              setVolume(event.currentTarget.volume);
              setMuted(event.currentTarget.muted);
            }}
            onError={source.onError}
          />
          {source.failed && (
            <div
              role="status"
              className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/90 p-2 text-center text-sm"
            >
              <p>Live playback is unavailable.</p>
              <Button variant="outline" size="sm" onClick={source.retry}>
                Retry Stream
              </Button>
            </div>
          )}
          {mini && (
            <div className={styles.overlay}>
              <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 bg-gradient-to-b from-black/90 to-transparent p-2 pb-5 text-white">
                <div className="mr-auto inline-flex items-center gap-2 rounded bg-black/70 px-2 py-1 text-xs font-semibold">
                  <span
                    className="size-2 rounded-full bg-red-500"
                    aria-hidden
                  />
                  Live
                  {startedAt && <StreamDuration startedAt={startedAt} />}
                </div>
                <button
                  className={styles.overlayButton}
                  aria-label="Expand Player"
                  title="Expand Player"
                  onClick={toggleMini}
                >
                  <Maximize2 size={16} />
                </button>
                <button
                  className={styles.overlayButton}
                  aria-label="Close Player"
                  title="Close Player"
                  onClick={onClose}
                >
                  <X size={18} />
                </button>
              </div>
              <p className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/90 to-transparent px-3 pt-5 pb-2 text-sm font-semibold text-white">
                {channel.title}
              </p>
            </div>
          )}
        </div>
        {!mini && (
          <div
            className={styles.chat}
            inert={!chatOpen}
            aria-hidden={!chatOpen}
          >
            <StreamViewerChat node={node} channel={actor} onClose={() => { setChatOpen(false); frame.current?.focus({ preventScroll: true }); }} />
          </div>
        )}
      </div>
      {!mini && (
        <>
          {notice && (
            <p role="status" className="px-3 text-sm">
              {notice}
            </p>
          )}
          <SocialVideoControls
            live
            playing={playing}
            muted={muted}
            volume={volume}
            fullscreen={fullscreen}
            chatOpen={chatOpen}
            theater={theater}
            onToggleTheater={() => setTheater((current) => !current)}
            onToggleChat={() => setChatOpen((open) => !open)}
            onTogglePlay={togglePlay}
            onToggleMute={toggleMute}
            onTogglePiP={toggleMini}
            onToggleFullscreen={
              typeof document !== "undefined" && document.fullscreenEnabled
                ? toggleFullscreen
                : undefined
            }
            onVolume={(value) => {
              if (video.current) {
                video.current.volume = value;
                video.current.muted = value === 0;
              }
            }}
          />
        </>
      )}
    </section>
  );
}
