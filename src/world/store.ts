import { create } from "zustand";

/** intro: arrival + hero; pilot: the visitor drives; tour: riding the Loop line;
 *  drone: flying the Drone Clinic's FPV quad (drone/); elevator: riding the Docking Hub's tether and
 *  driving its sky deck (elevator/); portal: the portal tower's summon cinematic, and later the trip
 *  through it (portal/); hand: carried down to the Robotics Lab and back (assembly/hand/). */
export type Mode = "intro" | "pilot" | "tour" | "drone" | "elevator" | "portal" | "hand";
export type Tier = "low" | "medium" | "high";
export type Backend = "starting" | "webgpu" | "webgl2" | "failed";

type WorldState = {
  mode: Mode;
  tier: Tier;
  backend: Backend;
  setMode: (m: Mode) => void;
  setTier: (t: Tier) => void;
  setBackend: (b: Backend) => void;
};

/** `?tier=low|medium|high` pins a tier (for testing); auto-adjust is then off. */
export const pinnedTier = (): Tier | null => {
  if (typeof window === "undefined") return null;
  const t = new URLSearchParams(window.location.search).get("tier");
  return t === "low" || t === "medium" || t === "high" ? t : null;
};

const initialTier = (): Tier => {
  if (typeof window === "undefined") return "medium";
  const pinned = pinnedTier();
  if (pinned) return pinned;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  return coarse ? "medium" : "high";
};

export const useWorld = create<WorldState>()((set) => ({
  mode: "intro",
  tier: initialTier(),
  backend: "starting",
  setMode: (mode) => set({ mode }),
  setTier: (tier) => set({ tier }),
  setBackend: (backend) => set({ backend }),
}));

export const TIERS: Tier[] = ["low", "medium", "high"];

// dev-only: `window.__world.getState().setTier("low")` to test tier changes by hand
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") Object.assign(window, { __world: useWorld });
