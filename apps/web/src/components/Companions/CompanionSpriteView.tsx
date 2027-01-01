"use client";

import { useEffect, useState } from "react";
import type { CompanionSprite } from "@/lib/companions";
import type { CompanionActorState, CompanionFrame } from "@/lib/companionSimulation";
import { cn } from "@/lib/utils";

interface CompanionSpriteViewProps {
  sprite: CompanionSprite;
  actor: CompanionActorState;
  frame: CompanionFrame;
  onInteract: () => void;
}

export function CompanionSpriteView({
  sprite,
  actor,
  frame,
  onInteract,
}: CompanionSpriteViewProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set());

  // Preload happy expression sheet so the first click reaction renders without flicker.
  useEffect(() => {
    if (!sprite.happySpriteUrl || typeof Image === "undefined") return;
    const preloader = new Image();
    preloader.src = sprite.happySpriteUrl;
  }, [sprite.happySpriteUrl]);

  const primaryFailed = failedUrls.has(sprite.spriteUrl);
  if (primaryFailed) return null;

  const activeUrl =
    frame.useHappySheet && sprite.happySpriteUrl && !failedUrls.has(sprite.happySpriteUrl)
      ? sprite.happySpriteUrl
      : sprite.spriteUrl;

  const displayWidth = sprite.frameWidth * sprite.pixelScale;
  const displayHeight = sprite.frameHeight * sprite.pixelScale;
  const sheetWidth = sprite.width * sprite.pixelScale;
  const sheetHeight = sprite.height * sprite.pixelScale;
  const offsetX = frame.col * displayWidth;
  const offsetY = frame.row * displayHeight;

  const isReacting = actor.reactionMs > 0;
  const showLabel = isReacting || hovered || focused;
  const roleLabel =
    sprite.kind === "atmochi"
      ? `Pet ${sprite.name} (Atmochi)`
      : `Wave at ${sprite.name} (rpg.actor)`;
  const badgeIcon = sprite.kind === "atmochi" ? "♥" : "✦";

  return (
    <div
      className="pointer-events-none absolute bottom-0 left-0 will-change-transform"
      style={{
        transform: `translate3d(${Math.round(actor.x - displayWidth / 2)}px, ${-frame.hopOffsetPx}px, 0)`,
      }}
    >
      {showLabel ? (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap rounded-full border border-border/80 bg-popover/95 px-2 py-0.5 text-[11px] font-medium text-popover-foreground shadow-sm backdrop-blur-sm transition-transform duration-150",
            isReacting && "-translate-y-1 border-primary/40",
          )}
        >
          {isReacting ? (
            <span className="mr-1 text-primary" aria-hidden="true">
              {badgeIcon}
            </span>
          ) : null}
          <span>{sprite.name}</span>
          {!isReacting && sprite.subtitle ? (
            <span className="ml-1 text-muted-foreground">· {sprite.subtitle}</span>
          ) : null}
        </div>
      ) : null}

      <button
        type="button"
        aria-label={roleLabel}
        title={sprite.name}
        data-companion-kind={sprite.kind}
        onClick={onInteract}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="pointer-events-auto block select-none rounded-lg p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ width: displayWidth, height: displayHeight }}
      >
        <span
          className="relative block overflow-hidden"
          style={{ width: displayWidth, height: displayHeight }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={activeUrl}
            alt=""
            aria-hidden="true"
            draggable={false}
            width={sheetWidth}
            height={sheetHeight}
            onError={() =>
              setFailedUrls((previous) => {
                if (previous.has(activeUrl)) return previous;
                const next = new Set(previous);
                next.add(activeUrl);
                return next;
              })
            }
            className="pointer-events-none block max-w-none select-none"
            style={{
              width: sheetWidth,
              height: sheetHeight,
              imageRendering: "pixelated",
              transform: `translate3d(${-offsetX}px, ${-offsetY}px, 0)`,
            }}
          />
        </span>
      </button>
    </div>
  );
}
