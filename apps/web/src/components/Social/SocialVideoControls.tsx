"use client";

import type { ReactNode } from "react";
import {
  Captions,
  ChevronDown,
  Maximize,
  Minimize,
  PanelRight,
  Pause,
  PictureInPicture2,
  Play,
  RectangleHorizontal,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Button } from "@/components/ui/button";

export interface SocialVideoControlsProps {
  playing: boolean;
  muted: boolean;
  theater: boolean;
  fullscreen: boolean;
  captionsOn: boolean;
  transcriptOpen: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playbackRate: number;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onToggleTheater: () => void;
  onToggleFullscreen?: () => void;
  onTogglePiP?: () => void;
  onToggleCaptions?: () => void;
  onToggleTranscript?: () => void;
  onSeek: (seconds: number) => void;
  onSkip: (deltaSeconds: number) => void;
  onVolume: (volume: number) => void;
  onPlaybackRate: (rate: number) => void;
}

function videoTime(seconds: number) {
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, "0")}`;
}

function ControlButton({
  label,
  shortcut,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant={pressed ? "secondary" : "ghost"}
      size="icon-sm"
      aria-label={label}
      aria-keyshortcuts={shortcut}
      aria-pressed={pressed}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function SkipIcon({ forward = false }: { forward?: boolean }) {
  const Arrow = forward ? RotateCw : RotateCcw;
  return (
    <span
      aria-hidden="true"
      className="relative grid size-5 place-items-center"
    >
      <Arrow className="size-5" />
      <span className="absolute inset-0 grid place-items-center pt-px text-[8px] leading-none font-semibold tabular-nums">
        10
      </span>
    </span>
  );
}

export function SocialVideoControls(props: SocialVideoControlsProps) {
  const canSeek = Number.isFinite(props.duration) && props.duration > 0;
  const duration = canSeek ? props.duration : 0;
  const elapsed = Number.isFinite(props.currentTime)
    ? Math.max(0, props.currentTime)
    : 0;
  const silent = props.muted || props.volume === 0;
  return (
    <div
      role="group"
      aria-label="Video Controls"
      className="flex shrink-0 flex-col gap-1 border-t bg-card px-3 py-2 text-card-foreground"
    >
      <input
        type="range"
        aria-label="Seek"
        min={0}
        max={duration}
        step="any"
        disabled={!canSeek}
        value={Math.min(elapsed, duration)}
        aria-valuetext={videoTime(elapsed)}
        className="h-5 w-full cursor-pointer accent-primary disabled:cursor-default"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            event.stopPropagation();
            props.onSkip(event.key === "ArrowLeft" ? -5 : 5);
          }
        }}
        onChange={(event) => props.onSeek(event.currentTarget.valueAsNumber)}
      />
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
        <div className="flex items-center">
          <ControlButton
            label={props.playing ? "Pause" : "Play"}
            shortcut="Space"
            onClick={props.onTogglePlay}
          >
            {props.playing ? <Pause /> : <Play />}
          </ControlButton>
          <ControlButton
            label="Back 10 Seconds"
            disabled={!canSeek}
            onClick={() => props.onSkip(-10)}
          >
            <SkipIcon />
          </ControlButton>
          <ControlButton
            label="Forward 10 Seconds"
            disabled={!canSeek}
            onClick={() => props.onSkip(10)}
          >
            <SkipIcon forward />
          </ControlButton>
        </div>
        <span className="mr-auto whitespace-nowrap px-1 font-mono text-xs text-muted-foreground tabular-nums">
          {videoTime(elapsed)} / {canSeek ? videoTime(duration) : "–:––"}
        </span>
        <div className="flex items-center gap-1">
          <ControlButton
            label={silent ? "Unmute" : "Mute"}
            shortcut="M"
            onClick={props.onToggleMute}
          >
            {silent ? <VolumeX /> : <Volume2 />}
          </ControlButton>
          <input
            type="range"
            aria-label="Volume"
            min={0}
            max={1}
            step={0.01}
            value={props.muted ? 0 : props.volume}
            aria-valuetext={`${Math.round((props.muted ? 0 : props.volume) * 100)}%`}
            className="h-5 w-12 cursor-pointer accent-primary"
            onChange={(event) =>
              props.onVolume(event.currentTarget.valueAsNumber)
            }
          />
        </div>
        {props.onToggleCaptions && (
          <ControlButton
            label="Captions"
            shortcut="C"
            pressed={props.captionsOn}
            onClick={props.onToggleCaptions}
          >
            <Captions />
          </ControlButton>
        )}
        <label className="relative inline-flex items-center">
          <select
            aria-label="Playback Speed"
            title="Playback Speed"
            value={props.playbackRate}
            className="h-8 appearance-none rounded-xl bg-card pl-2 pr-9 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) =>
              props.onPlaybackRate(Number(event.currentTarget.value))
            }
          >
            {[0.5, 1, 1.25, 1.5, 2].map((speed) => (
              <option key={speed} value={speed}>
                {speed}×
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute right-3 size-4"
          />
        </label>
        <div className="flex items-center">
          {props.onToggleTranscript && (
            <ControlButton
              label="Transcript"
              shortcut="T"
              pressed={props.transcriptOpen}
              onClick={props.onToggleTranscript}
            >
              <PanelRight />
            </ControlButton>
          )}
          {props.onTogglePiP && (
            <ControlButton
              label="Picture-in-Picture"
              onClick={props.onTogglePiP}
            >
              <PictureInPicture2 />
            </ControlButton>
          )}
          {!props.fullscreen && (
            <ControlButton
              label="Theater Mode"
              pressed={props.theater}
              onClick={props.onToggleTheater}
            >
              <RectangleHorizontal />
            </ControlButton>
          )}
          {props.onToggleFullscreen && (
            <ControlButton
              label={props.fullscreen ? "Exit Fullscreen" : "Fullscreen"}
              shortcut="F"
              onClick={props.onToggleFullscreen}
            >
              {props.fullscreen ? <Minimize /> : <Maximize />}
            </ControlButton>
          )}
        </div>
      </div>
    </div>
  );
}
