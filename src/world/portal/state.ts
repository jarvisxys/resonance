import { uniform } from "three/tsl";
import { create } from "zustand";

// The portal's shared state: the uniforms the summon (summon.ts) drives and the tower's materials
// (tower.ts) and effects (fx/) read, and what the HUD needs.
//
// At rest the stone, the ring and the cables stay dark and only the signs shine. The summon calls
// energy down from a storm over the crystal: it pours down the tower as a front (lit above it, a
// bright band riding it), the ring's lamps light from the top down, the cables surge, the portal
// bursts open and its light falls on everything round it.

/** 0..1: how lit the tower is where the energy has reached (dev: window.__portal.power.value) */
export const portalPower = uniform(0);
/** height (m) of the energy front: the tower is lit above it. Below everything (-20) = all lit */
export const portalFront = uniform(-20);
/** the band of light riding the front, 0..1 */
export const portalWave = uniform(0);
/** 0..1: the ring's lamps lighting from its top down both sides */
export const portalRing = uniform(0);
/** 0..1: the cables' fast pulses into the gate */
export const portalSurge = uniform(0);
/** a strike on the crystal, 0..1 decaying */
export const portalFlash = uniform(0);
/** 0..1: the open portal's light on the tower and the landing round it */
export const portalGlow = uniform(0);
/** how far the portal has opened: 0 shut, 1 open (overshoots a little as it bursts) */
export const portalOpen = uniform(0);

export type PortalStage = "idle" | "summon" | "open" | "closing";

type PortalHud = {
  stage: PortalStage;
  /** Lyra is at the gate and can summon it (idle) or fly into it (open) */
  prompt: boolean;
  /** she is flying into the portal or back out of it (flight.ts) */
  flying: boolean;
};

export const usePortal = create<PortalHud>()(() => ({ stage: "idle", prompt: false, flying: false }));

/** the HUD's buttons (F does the same) */
export const portalAction = { summon: false, skip: false, enter: false };
export const summonPortal = () => (portalAction.summon = true);
export const skipSummon = () => (portalAction.skip = true);
export const enterPortal = () => (portalAction.enter = true);
