"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useAppearance } from "@/hooks/useAppearance";
import { useAuth } from "@/hooks/useAuth";
import { useUserCompanions } from "@/hooks/useUserCompanions";
import type { CompanionKind, UserCompanions } from "@/lib/companions";
import {
  COMPANION_REACTION_MS,
  createCompanionSimulation,
  resizeCompanionSimulation,
  spriteFrameForActor,
  stepCompanionSimulation,
  triggerCompanionReaction,
  type CompanionSimulationState,
} from "@/lib/companionSimulation";
import { CompanionLeash } from "./CompanionLeash";
import { CompanionSpriteView } from "./CompanionSpriteView";

function readReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function subscribeReducedMotion(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener?.("change", listener);
  return () => media.removeEventListener?.("change", listener);
}

function CompanionPromenade({ companions }: { companions: UserCompanions }) {
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    readReducedMotion,
    () => false,
  );
  const { rpgActor, atmochi } = companions;
  const hasRpgActor = Boolean(rpgActor);
  const hasAtmochi = Boolean(atmochi);

  const [simulation, setSimulation] = useState<CompanionSimulationState | null>(() =>
    createCompanionSimulation({
      hasRpgActor,
      hasAtmochi,
      viewportWidth: typeof window !== "undefined" ? window.innerWidth : 1024,
    }),
  );

  useEffect(() => {
    const onResize = () => {
      setSimulation((previous) =>
        previous ? resizeCompanionSimulation(previous, window.innerWidth) : previous,
      );
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const reducedReactionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (reducedReactionTimer.current) clearTimeout(reducedReactionTimer.current);
    };
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const requestFrame = globalThis.requestAnimationFrame;
    const cancelFrame = globalThis.cancelAnimationFrame;
    if (typeof requestFrame !== "function") return;
    let rafId = 0;
    let lastTime = 0;

    const tick = (now: number) => {
      if (!document.hidden) {
        if (lastTime > 0) {
          const dt = now - lastTime;
          setSimulation((previous) => (previous ? stepCompanionSimulation(previous, dt) : previous));
        }
        lastTime = now;
      } else {
        lastTime = 0;
      }
      rafId = requestFrame(tick);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        lastTime = 0;
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    rafId = requestFrame(tick);
    return () => {
      if (typeof cancelFrame === "function") cancelFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [reducedMotion]);

  const handleInteract = useCallback(
    (kind: CompanionKind) => {
      setSimulation((previous) => (previous ? triggerCompanionReaction(previous, kind) : previous));
      if (reducedMotion) {
        if (reducedReactionTimer.current) clearTimeout(reducedReactionTimer.current);
        reducedReactionTimer.current = setTimeout(() => {
          setSimulation((previous) =>
            previous
              ? {
                  ...previous,
                  rpgActor: previous.rpgActor ? { ...previous.rpgActor, reactionMs: 0, hopProgress: 0 } : null,
                  atmochi: previous.atmochi ? { ...previous.atmochi, reactionMs: 0, hopProgress: 0 } : null,
                }
              : previous,
          );
        }, COMPANION_REACTION_MS);
      }
    },
    [reducedMotion],
  );

  if (!simulation) return null;

  const rpgFrame =
    rpgActor && simulation.rpgActor
      ? spriteFrameForActor(rpgActor, simulation.rpgActor, reducedMotion)
      : null;
  const atmochiFrame =
    atmochi && simulation.atmochi
      ? spriteFrameForActor(atmochi, simulation.atmochi, reducedMotion)
      : null;

  return (
    <div
      data-testid="companion-overlay"
      aria-label="Walking Companions"
      className="pointer-events-none fixed inset-x-0 z-30 h-32 overflow-visible"
      style={{ bottom: "var(--mobile-navigation-clearance, 0px)" }}
    >
      {rpgActor && atmochi && simulation.rpgActor && simulation.atmochi && rpgFrame && atmochiFrame ? (
        <CompanionLeash
          rpgActor={simulation.rpgActor}
          atmochi={simulation.atmochi}
          rpgHopPx={rpgFrame.hopOffsetPx}
          atmochiHopPx={atmochiFrame.hopOffsetPx}
          rpgHeightPx={rpgActor.frameHeight * rpgActor.pixelScale}
          atmochiHeightPx={atmochi.frameHeight * atmochi.pixelScale}
          viewportWidth={simulation.viewportWidth}
        />
      ) : null}

      {rpgActor && simulation.rpgActor && rpgFrame ? (
        <CompanionSpriteView
          sprite={rpgActor}
          actor={simulation.rpgActor}
          frame={rpgFrame}
          onInteract={() => handleInteract("rpgActor")}
        />
      ) : null}

      {atmochi && simulation.atmochi && atmochiFrame ? (
        <CompanionSpriteView
          sprite={atmochi}
          actor={simulation.atmochi}
          frame={atmochiFrame}
          onInteract={() => handleInteract("atmochi")}
        />
      ) : null}
    </div>
  );
}

/**
 * Renders the signed-in user's rpg.actor walking their Atmochi pet along the
 * bottom edge of the web app when enabled in Appearance settings.
 */
export function CompanionOverlay() {
  const pathname = usePathname();
  const { session } = useAuth();
  const { showCompanions } = useAppearance();

  const isPublicPage = pathname === "/" || pathname === "/login";
  const active = showCompanions && !isPublicPage && Boolean(session?.did);
  const { data } = useUserCompanions(session?.did, active);

  if (!active || !data || (!data.rpgActor && !data.atmochi)) {
    return null;
  }

  const compositionKey = `${session?.did}:${data.rpgActor ? "r" : ""}${data.atmochi ? "a" : ""}`;
  return <CompanionPromenade key={compositionKey} companions={data} />;
}
