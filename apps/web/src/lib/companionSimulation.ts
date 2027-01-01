import type { CompanionDirection, CompanionKind, CompanionSprite } from "@/lib/companions";

export type CompanionWalkMode = "pair" | "rpgActor" | "atmochi";

export interface CompanionActorState {
  /** Horizontal center position in CSS pixels from the viewport left edge. */
  x: number;
  facing: CompanionDirection;
  moving: boolean;
  /** Accumulated walking time in ms used to step through `frameOrder`. */
  walkElapsedMs: number;
  /** Normalized hop progress: 0 = grounded, (0..1] = mid-hop arc. */
  hopProgress: number;
  /** Remaining duration (ms) of an interactive pet/wave reaction. */
  reactionMs: number;
  /** Monotonic counter incremented each time the companion is clicked. */
  reactionCount: number;
}

export interface CompanionSimulationState {
  mode: CompanionWalkMode;
  viewportWidth: number;
  leaderPhase: "walking" | "paused";
  phaseRemainingMs: number;
  targetX: number;
  lastHorizontalFacing: "left" | "right";
  rpgActor: CompanionActorState | null;
  atmochi: CompanionActorState | null;
}

export interface CompanionFrame {
  col: number;
  row: number;
  useHappySheet: boolean;
  hopOffsetPx: number;
}

export const COMPANION_EDGE_MARGIN = 64;
export const COMPANION_WALK_SPEED = 44; // px/s
export const COMPANION_PET_FOLLOW_GAP = 56; // px behind rpg.actor center
export const COMPANION_PET_CATCHUP_SPEED = 54; // px/s
export const COMPANION_REACTION_MS = 1800;
const COMPANION_PARTNER_REACTION_MS = 1400;
const HOP_DURATION_MS = 380;
const MAX_STEP_DT_MS = 100;
const PAUSE_MIN_MS = 2200;
const PAUSE_SPAN_MS = 2600;

function clamp(value: number, min: number, max: number): number {
  if (min > max) return (min + max) / 2;
  return Math.max(min, Math.min(max, value));
}

function trackBounds(viewportWidth: number, mode: CompanionWalkMode) {
  const safeWidth = Math.max(160, viewportWidth);
  const margin = Math.min(COMPANION_EDGE_MARGIN, Math.floor(safeWidth * 0.18));
  const petExtra = mode === "pair" ? Math.min(COMPANION_PET_FOLLOW_GAP, Math.floor(safeWidth * 0.22)) : 0;
  const minLeaderX = margin + Math.floor(petExtra * 0.5);
  const maxLeaderX = Math.max(minLeaderX, safeWidth - margin - Math.floor(petExtra * 0.5));
  return {
    safeWidth,
    minPetX: margin,
    maxPetX: Math.max(margin, safeWidth - margin),
    minLeaderX,
    maxLeaderX,
    followGap: Math.min(COMPANION_PET_FOLLOW_GAP, Math.max(36, Math.floor(safeWidth * 0.16))),
  };
}

function pickNextTargetX(
  currentX: number,
  minX: number,
  maxX: number,
  rng: () => number,
): number {
  const span = maxX - minX;
  if (span <= 8) return currentX;
  const minTravel = Math.min(180, span * 0.4);
  for (let attempt = 0; attempt < 6; attempt++) {
    const candidate = minX + rng() * span;
    if (Math.abs(candidate - currentX) >= minTravel) return candidate;
  }
  // Fallback toward whichever side has more room.
  const toRight = maxX - currentX;
  const toLeft = currentX - minX;
  return toRight >= toLeft ? maxX : minX;
}

function createActor(x: number, facing: CompanionDirection, moving: boolean): CompanionActorState {
  return {
    x,
    facing,
    moving,
    walkElapsedMs: 0,
    hopProgress: 0,
    reactionMs: 0,
    reactionCount: 0,
  };
}

export function createCompanionSimulation({
  hasRpgActor,
  hasAtmochi,
  viewportWidth,
  rng = Math.random,
}: {
  hasRpgActor: boolean;
  hasAtmochi: boolean;
  viewportWidth: number;
  rng?: () => number;
}): CompanionSimulationState | null {
  if (!hasRpgActor && !hasAtmochi) return null;
  const mode: CompanionWalkMode =
    hasRpgActor && hasAtmochi ? "pair" : hasRpgActor ? "rpgActor" : "atmochi";
  const bounds = trackBounds(viewportWidth, mode);
  const startX = clamp(bounds.safeWidth * 0.28, bounds.minLeaderX, bounds.maxLeaderX);
  const targetX = pickNextTargetX(startX, bounds.minLeaderX, bounds.maxLeaderX, rng);
  const horizontal: "left" | "right" = targetX >= startX ? "right" : "left";

  if (mode === "pair") {
    const trailSign = horizontal === "right" ? -1 : 1;
    const petX = clamp(startX + trailSign * bounds.followGap, bounds.minPetX, bounds.maxPetX);
    return {
      mode,
      viewportWidth: bounds.safeWidth,
      leaderPhase: "walking",
      phaseRemainingMs: 0,
      targetX,
      lastHorizontalFacing: horizontal,
      rpgActor: createActor(startX, horizontal, true),
      atmochi: createActor(petX, horizontal, true),
    };
  }

  return {
    mode,
    viewportWidth: bounds.safeWidth,
    leaderPhase: "walking",
    phaseRemainingMs: 0,
    targetX,
    lastHorizontalFacing: horizontal,
    rpgActor: mode === "rpgActor" ? createActor(startX, horizontal, true) : null,
    atmochi: mode === "atmochi" ? createActor(startX, horizontal, true) : null,
  };
}

function advanceTimers(
  actor: CompanionActorState,
  dtMs: number,
  continuousHop = false,
): CompanionActorState {
  let hopProgress = actor.hopProgress;
  let reactionMs = actor.reactionMs;

  if (reactionMs > 0) {
    reactionMs = Math.max(0, reactionMs - dtMs);
  }

  if (hopProgress > 0) {
    hopProgress += dtMs / HOP_DURATION_MS;
    if (hopProgress >= 1) {
      if (reactionMs > COMPANION_REACTION_MS * 0.55) {
        // Joyful second hop while a click reaction is still fresh.
        hopProgress = 0.001;
      } else if (continuousHop) {
        hopProgress = hopProgress % 1 || 0.001;
      } else {
        hopProgress = 0;
      }
    }
  } else if (continuousHop) {
    hopProgress = Math.min(0.999, dtMs / HOP_DURATION_MS);
  }

  return { ...actor, hopProgress, reactionMs };
}

export function stepCompanionSimulation(
  state: CompanionSimulationState,
  rawDtMs: number,
  rng: () => number = Math.random,
): CompanionSimulationState {
  const dtMs = Math.max(0, Math.min(MAX_STEP_DT_MS, rawDtMs));
  if (dtMs === 0) return state;
  const dtSec = dtMs / 1000;
  const bounds = trackBounds(state.viewportWidth, state.mode);

  let rpgActor = state.rpgActor ? advanceTimers(state.rpgActor, dtMs, false) : null;
  let atmochi = state.atmochi ? advanceTimers(state.atmochi, dtMs, state.atmochi.moving) : null;

  const reacting = (rpgActor?.reactionMs ?? 0) > 0 || (atmochi?.reactionMs ?? 0) > 0;
  if (reacting) {
    if (rpgActor) rpgActor = { ...rpgActor, moving: false, facing: "down" };
    if (atmochi) atmochi = { ...atmochi, moving: false, facing: "down" };
    return { ...state, rpgActor, atmochi };
  }

  const leaderIsRpg = state.mode !== "atmochi";
  let leader = (leaderIsRpg ? rpgActor : atmochi)!;
  let leaderPhase = state.leaderPhase;
  let phaseRemainingMs = state.phaseRemainingMs;
  let targetX = clamp(state.targetX, bounds.minLeaderX, bounds.maxLeaderX);
  let lastHorizontalFacing = state.lastHorizontalFacing;

  if (leaderPhase === "paused") {
    phaseRemainingMs = Math.max(0, phaseRemainingMs - dtMs);
    leader = { ...leader, moving: false, facing: "down" };
    if (phaseRemainingMs <= 0) {
      targetX = pickNextTargetX(leader.x, bounds.minLeaderX, bounds.maxLeaderX, rng);
      if (Math.abs(targetX - leader.x) > 2) {
        leaderPhase = "walking";
        lastHorizontalFacing = targetX >= leader.x ? "right" : "left";
        leader = { ...leader, moving: true, facing: lastHorizontalFacing };
      } else {
        phaseRemainingMs = PAUSE_MIN_MS;
      }
    }
  } else {
    const delta = targetX - leader.x;
    const step = COMPANION_WALK_SPEED * dtSec;
    if (Math.abs(delta) <= Math.max(2, step)) {
      leader = {
        ...leader,
        x: targetX,
        moving: false,
        facing: "down",
      };
      leaderPhase = "paused";
      phaseRemainingMs = PAUSE_MIN_MS + rng() * PAUSE_SPAN_MS;
    } else {
      const direction: "left" | "right" = delta > 0 ? "right" : "left";
      lastHorizontalFacing = direction;
      leader = {
        ...leader,
        x: clamp(leader.x + Math.sign(delta) * step, bounds.minLeaderX, bounds.maxLeaderX),
        facing: direction,
        moving: true,
        walkElapsedMs: leader.walkElapsedMs + dtMs,
        // Solo Atmochi hops continuously while moving.
        hopProgress: !leaderIsRpg && leader.hopProgress === 0 ? 0.001 : leader.hopProgress,
      };
    }
  }

  if (leaderIsRpg) {
    rpgActor = leader;
  } else {
    atmochi = leader;
  }

  // In pair mode, the Atmochi trails behind the RPG Actor like a pet on a walk.
  if (state.mode === "pair" && rpgActor && atmochi) {
    const trailSign = lastHorizontalFacing === "right" ? -1 : 1;
    const desiredPetX = clamp(
      rpgActor.x + trailSign * bounds.followGap,
      bounds.minPetX,
      bounds.maxPetX,
    );
    const petDelta = desiredPetX - atmochi.x;
    const absDelta = Math.abs(petDelta);

    if (absDelta > 3) {
      // Match owner's walking pace once close so the pet never jitters back and forth.
      const speed = absDelta > bounds.followGap * 0.6 ? COMPANION_PET_CATCHUP_SPEED : COMPANION_WALK_SPEED;
      const move = Math.min(absDelta, speed * dtSec);
      const petFacing: "left" | "right" = petDelta > 0 ? "right" : "left";
      // Atmochi hops continuously as it trots behind the RPG Actor.
      atmochi = {
        ...atmochi,
        x: clamp(atmochi.x + Math.sign(petDelta) * move, bounds.minPetX, bounds.maxPetX),
        facing: petFacing,
        moving: true,
        walkElapsedMs: atmochi.walkElapsedMs + dtMs,
        hopProgress: atmochi.hopProgress === 0 ? 0.001 : atmochi.hopProgress,
      };
    } else {
      atmochi = {
        ...atmochi,
        x: desiredPetX,
        moving: false,
        facing: rpgActor.facing,
      };
    }
  }

  return {
    ...state,
    leaderPhase,
    phaseRemainingMs,
    targetX,
    lastHorizontalFacing,
    rpgActor,
    atmochi,
  };
}

export function triggerCompanionReaction(
  state: CompanionSimulationState,
  target: CompanionKind,
): CompanionSimulationState {
  const react = (actor: CompanionActorState | null, primary: boolean): CompanionActorState | null => {
    if (!actor) return null;
    return {
      ...actor,
      moving: false,
      facing: "down",
      hopProgress: 0.001,
      reactionMs: primary ? COMPANION_REACTION_MS : COMPANION_PARTNER_REACTION_MS,
      reactionCount: primary ? actor.reactionCount + 1 : actor.reactionCount,
    };
  };

  return {
    ...state,
    rpgActor: react(state.rpgActor, target === "rpgActor"),
    atmochi: react(state.atmochi, target === "atmochi"),
  };
}

export function resizeCompanionSimulation(
  state: CompanionSimulationState,
  viewportWidth: number,
): CompanionSimulationState {
  const bounds = trackBounds(viewportWidth, state.mode);
  return {
    ...state,
    viewportWidth: bounds.safeWidth,
    targetX: clamp(state.targetX, bounds.minLeaderX, bounds.maxLeaderX),
    rpgActor: state.rpgActor
      ? { ...state.rpgActor, x: clamp(state.rpgActor.x, bounds.minLeaderX, bounds.maxLeaderX) }
      : null,
    atmochi: state.atmochi
      ? {
          ...state.atmochi,
          x: clamp(
            state.atmochi.x,
            state.mode === "pair" ? bounds.minPetX : bounds.minLeaderX,
            state.mode === "pair" ? bounds.maxPetX : bounds.maxLeaderX,
          ),
        }
      : null,
  };
}

export function spriteFrameForActor(
  sprite: CompanionSprite,
  actor: CompanionActorState,
  reducedMotion: boolean,
): CompanionFrame {
  const row = sprite.directionRows[actor.facing] ?? 0;
  const col =
    !reducedMotion && actor.moving && sprite.frameOrder.length > 0
      ? sprite.frameOrder[Math.floor(actor.walkElapsedMs / sprite.animationSpeed) % sprite.frameOrder.length]
      : sprite.idleFrame;
  const hopHeight =
    sprite.kind === "atmochi"
      ? actor.reactionMs > 0
        ? 16
        : 9
      : 10;
  const hopOffsetPx =
    reducedMotion || actor.hopProgress <= 0
      ? 0
      : Math.round(Math.sin(Math.min(1, actor.hopProgress) * Math.PI) * hopHeight);

  return {
    col,
    row,
    useHappySheet: Boolean(sprite.happySpriteUrl && actor.reactionMs > 0),
    hopOffsetPx,
  };
}
