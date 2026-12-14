"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AppBskyEmbedVideo } from "@atproto/api";
import { useSocialVideoSource } from "./useSocialVideoSource";
import { useClientHydrated } from "@/hooks/useClientHydrated";
import { Button } from "@/components/ui/button";
import { SocialAltTextBadge } from "./SocialAltTextBadge";
import { SocialVideoControls } from "./SocialVideoControls";
import { SocialVideoTranscript } from "./SocialVideoTranscript";
import { useSocialVideoTranscript } from "./useSocialVideoTranscript";
import { bindVideoMediaSession } from "./videoMediaSession";
import { socialHttpsUrl } from "./socialUrls";

export function SocialVideoPlayer({
  video,
  src,
  title,
  author,
  captionTracks,
}: {
  video: AppBskyEmbedVideo.View;
  src: string;
  title?: string;
  author?: string;
  captionTracks?: ReactNode;
}) {
  const terms = useSocialTerminology();
  const ref = useRef<HTMLVideoElement>(null);
  const source = useSocialVideoSource(ref, src);
  const ratio = video.aspectRatio;
  const validRatio =
    ratio &&
    Number.isFinite(ratio.width) &&
    Number.isFinite(ratio.height) &&
    ratio.width > 0 &&
    ratio.height > 0;
  const aspectRatio = validRatio
    ? `${ratio.width} / ${ratio.height}`
    : "16 / 9";
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const releaseMediaSession = useRef<() => void>(() => {});
  const [theater, setTheater] = useState(false);
  const hydrated = useClientHydrated();
  const [fullscreen, setFullscreen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [altOpen, setAltOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const tracks = useSocialVideoTranscript(
    ref,
    src,
    source.attempt,
    transcriptOpen,
  );
  const heading = title?.trim() || `${terms.post} Video`;
  const expanded = theater || fullscreen;
  useEffect(() => {
    const changed = () =>
      setFullscreen(document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", changed);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      releaseMediaSession.current();
    };
  }, []);
  function seek(seconds: number) {
    const media = ref.current;
    if (media && Number.isFinite(media.duration)) {
      media.currentTime = Math.max(0, Math.min(media.duration, seconds));
      setCurrentTime(media.currentTime);
    }
  }
  function togglePlay() {
    const media = ref.current;
    if (!media) return;
    if (media.paused)
      void media.play().catch(() => setNotice("Playback could not start."));
    else media.pause();
  }
  function toggleMute() {
    const media = ref.current;
    if (!media) return;
    if (!media.volume) {
      media.volume = 1;
      media.muted = false;
    } else media.muted = !media.muted;
  }
  function toggleTheater() {
    const shell = dialog.current;
    if (!shell || fullscreen) return;
    // Keep the media element mounted while moving the viewer into the top layer.
    if (
      typeof shell.showModal === "function" &&
      typeof shell.close === "function" &&
      typeof shell.show === "function"
    ) {
      shell.close();
      if (theater) shell.show();
      else shell.showModal();
    }
    setTheater(!theater);
    frame.current?.focus();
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
  async function togglePiP() {
    try {
      if (document.pictureInPictureElement === ref.current)
        await document.exitPictureInPicture();
      else await ref.current?.requestPictureInPicture();
    } catch {
      setNotice("Picture-in-picture is unavailable.");
    }
  }
  function handleKey(event: React.KeyboardEvent) {
    const target = event.target as HTMLElement;
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      target.closest(
        "select,textarea,[contenteditable=true],input:not([type=range])",
      )
    )
      return;
    const key = event.key.toLowerCase();
    if (
      (key.startsWith("arrow") && target.matches("input")) ||
      (key === " " && target.closest("button"))
    )
      return;
    const media = ref.current;
    if (!media) return;
    switch (key) {
      case "arrowleft":
      case "arrowright":
      case "mediarewind":
      case "mediafastforward":
        seek(
          media.currentTime +
            {
              arrowleft: -5,
              arrowright: 5,
              mediarewind: -10,
              mediafastforward: 10,
            }[key],
        );
        break;
      case " ":
      case "mediaplaypause":
        if (!event.repeat) togglePlay();
        break;
      case "mediaplay":
        if (media.paused && !event.repeat) togglePlay();
        break;
      case "mediapause":
        media.pause();
        break;
      case "m":
        if (!event.repeat) toggleMute();
        break;
      case "c":
        if (tracks.available && !event.repeat) tracks.toggleCaptions();
        break;
      case "t":
        if (tracks.available && !event.repeat)
          setTranscriptOpen((open) => !open);
        break;
      case "f":
        if (!event.repeat && frame.current?.requestFullscreen)
          void toggleFullscreen();
        break;
      case "escape":
        if (fullscreen) void toggleFullscreen();
        else if (theater) toggleTheater();
        else return;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
  return (
    <dialog
      open
      ref={dialog}
      role={theater ? "dialog" : "region"}
      aria-label="Video Viewer"
      onCancel={(event) => {
        if (theater) {
          event.preventDefault();
          toggleTheater();
        }
      }}
      className={
        theater
          ? "fixed inset-0 m-auto h-[90dvh] max-h-full w-[min(96vw,80rem)] max-w-full overflow-hidden rounded-xl border bg-card p-0 text-card-foreground backdrop:bg-black/80"
          : "static m-0 w-full max-w-none border-0 bg-transparent p-0 text-inherit"
      }
    >
      <div
        ref={frame}
        tabIndex={0}
        onKeyDown={handleKey}
        onClick={(event) => event.stopPropagation()}
        className={`@container flex min-w-0 flex-col overflow-hidden bg-card text-card-foreground focus-visible:outline-ring fullscreen:h-full fullscreen:w-full ${expanded ? "h-full" : "rounded-xl border"}`}
      >
        {expanded && (
          <header className="shrink-0 px-4 py-3">
            <h2 className="line-clamp-2 text-base font-semibold">{heading}</h2>
            {author && (
              <p className="text-sm text-muted-foreground">{author}</p>
            )}
          </header>
        )}
        <div
          className={`flex min-h-0 flex-col @lg:flex-row ${expanded ? "flex-1" : ""}`}
        >
          <div
            className="relative min-h-0 min-w-0 overflow-hidden bg-black @lg:flex-1"
            style={expanded ? { flex: "1 1 0%" } : { aspectRatio }}
          >
            <video
              ref={ref}
              playsInline
              preload="metadata"
              poster={socialHttpsUrl(video.thumbnail)}
              tabIndex={0}
              aria-label={video.alt || `${terms.post} Video`}
              width={validRatio ? ratio.width : undefined}
              height={validRatio ? ratio.height : undefined}
              onClick={togglePlay}
              onPlay={(event) => {
                setNotice("");
                setPlaying(true);
                releaseMediaSession.current();
                releaseMediaSession.current = bindVideoMediaSession(
                  event.currentTarget,
                  heading,
                  author,
                );
              }}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onTimeUpdate={(event) =>
                setCurrentTime(event.currentTarget.currentTime)
              }
              onDurationChange={(event) =>
                setDuration(event.currentTarget.duration)
              }
              onLoadedMetadata={(event) =>
                setDuration(event.currentTarget.duration)
              }
              onRateChange={(event) =>
                setPlaybackRate(event.currentTarget.playbackRate)
              }
              onVolumeChange={(event) => {
                setVolume(event.currentTarget.volume);
                setMuted(event.currentTarget.muted);
              }}
              onError={source.onError}
              className="block h-full w-full object-contain"
            >
              {captionTracks}
            </video>
            {video.alt &&
              (expanded ? (
                <div className="absolute right-2 top-2 max-w-[80%] text-right">
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label="View Video Alt Text"
                    aria-expanded={altOpen}
                    onClick={() => setAltOpen(!altOpen)}
                  >
                    ALT
                  </Button>
                  {altOpen && (
                    <p className="mt-1 max-h-32 overflow-auto rounded bg-background p-2 text-left text-sm">
                      {video.alt}
                    </p>
                  )}
                </div>
              ) : (
                <SocialAltTextBadge
                  alt={video.alt}
                  label="View Video Alt Text"
                />
              ))}
            {source.failed && (
              <div
                role="status"
                className="absolute inset-0 flex flex-wrap items-center justify-center gap-3 bg-background/90 p-3 text-sm text-muted-foreground"
              >
                <p>Video Could Not Be Loaded.</p>
                <Button size="sm" variant="outline" onClick={source.retry}>
                  Retry Video
                </Button>
              </div>
            )}
          </div>
          {tracks.available && transcriptOpen && (
            <SocialVideoTranscript
              cues={tracks.cues}
              currentTime={currentTime}
              onSeek={seek}
              onClose={() => setTranscriptOpen(false)}
            />
          )}
        </div>
        {notice && (
          <p role="status" className="px-3 text-sm">
            {notice}
          </p>
        )}
        <SocialVideoControls
          playing={playing}
          currentTime={currentTime}
          duration={duration}
          volume={volume}
          muted={muted}
          playbackRate={playbackRate}
          theater={theater}
          fullscreen={fullscreen}
          captionsOn={tracks.captionsEnabled}
          transcriptOpen={transcriptOpen}
          onTogglePlay={togglePlay}
          onToggleMute={toggleMute}
          onToggleTheater={toggleTheater}
          onSeek={seek}
          onSkip={(delta) => seek((ref.current?.currentTime ?? 0) + delta)}
          onVolume={(value) => {
            if (ref.current) {
              ref.current.volume = value;
              ref.current.muted = value === 0;
            }
          }}
          onPlaybackRate={(value) => {
            if (ref.current) ref.current.playbackRate = value;
          }}
          onToggleFullscreen={
            hydrated && document.fullscreenEnabled ? toggleFullscreen : undefined
          }
          onTogglePiP={hydrated && document.pictureInPictureEnabled ? togglePiP : undefined}
          onToggleCaptions={
            tracks.available ? tracks.toggleCaptions : undefined
          }
          onToggleTranscript={
            tracks.available
              ? () => setTranscriptOpen(!transcriptOpen)
              : undefined
          }
        />
      </div>
    </dialog>
  );
}
