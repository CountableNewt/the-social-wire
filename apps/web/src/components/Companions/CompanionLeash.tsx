"use client";

import type { CompanionActorState } from "@/lib/companionSimulation";

interface CompanionLeashProps {
  rpgActor: CompanionActorState;
  atmochi: CompanionActorState;
  rpgHopPx: number;
  atmochiHopPx: number;
  rpgHeightPx: number;
  atmochiHeightPx: number;
  viewportWidth: number;
}

const MAX_LEASH_SPAN_PX = 180;
const LEASH_STAGE_HEIGHT_PX = 128;

/**
 * Draws a subtle curved leash between the rpg.actor and their Atmochi when
 * walking together along the bottom edge of the app.
 */
export function CompanionLeash({
  rpgActor,
  atmochi,
  rpgHopPx,
  atmochiHopPx,
  rpgHeightPx,
  atmochiHeightPx,
  viewportWidth,
}: CompanionLeashProps) {
  const span = Math.abs(rpgActor.x - atmochi.x);
  if (span > MAX_LEASH_SPAN_PX) return null;

  const handOffset = rpgActor.x >= atmochi.x ? -12 : 12;
  const x1 = rpgActor.x + handOffset;
  const y1 = LEASH_STAGE_HEIGHT_PX - Math.round(rpgHeightPx * 0.34) - rpgHopPx;

  const collarOffset = atmochi.x <= rpgActor.x ? 8 : -8;
  const x2 = atmochi.x + collarOffset;
  const y2 = LEASH_STAGE_HEIGHT_PX - Math.round(atmochiHeightPx * 0.36) - atmochiHopPx;

  const midX = (x1 + x2) / 2;
  const slack = Math.max(4, Math.min(18, 22 - span * 0.16));
  const controlY = Math.min(LEASH_STAGE_HEIGHT_PX - 4, Math.max(y1, y2) + slack);

  return (
    <svg
      aria-hidden="true"
      width={viewportWidth}
      height={LEASH_STAGE_HEIGHT_PX}
      viewBox={`0 0 ${viewportWidth} ${LEASH_STAGE_HEIGHT_PX}`}
      className="pointer-events-none absolute bottom-0 left-0 overflow-visible text-foreground/35 dark:text-foreground/45"
    >
      <path
        d={`M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${midX.toFixed(1)} ${controlY.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
      />
    </svg>
  );
}
