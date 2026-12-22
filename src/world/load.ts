import { create } from "zustand";
import { signatureBot } from "@/content";

// Real load progress, reported by the pieces as they finish, plus the loader's stage
// machine. Nothing here imports three, so the HUD can paint before the 3D chunk arrives.
//
//   boot     dark screen and a counter, until the renderer and a loader scene are in
//   scene    a little dark scene plays (the Probe doing something) while the city loads
//   outro    the city is ready: the scene plays its ending
//   handover the screen dips to black
//   world    the city is on screen; the arrival shot runs (done = true)

export type LoadStep = "boot" | "module" | "renderer" | "probe" | "textures" | "frames";
export type LoaderScene = "assemble" | "synth" | "pod" | "torch";
export type LoaderStage = "boot" | "scene" | "outro" | "handover" | "world";

export const LOADER_SCENES: LoaderScene[] = ["assemble", "synth", "pod", "torch"];

const STEPS: { step: LoadStep; at: number }[] = [
  { step: "boot", at: 0.04 },
  { step: "module", at: 0.16 },
  { step: "renderer", at: 0.3 },
  { step: "probe", at: 0.42 },
  { step: "textures", at: 0.75 },
  { step: "frames", at: 1 },
];

/** What the signature bot is up to, under the counter. */
const BOT = signatureBot.name;
export const SCENE_CAPTION: Record<LoaderScene, { work: string; done: string }> = {
  assemble: { work: `${BOT} is putting herself together`, done: "All parts accounted for" },
  synth: { work: `${BOT} is warming up the synth`, done: "In tune" },
  pod: { work: `${BOT} is charging`, done: "Fully charged" },
  torch: { work: `${BOT} is looking for the lights`, done: "Found the breaker" },
};

type LoadState = {
  /** real progress 0..1 */
  progress: number;
  /** what the counter shows: smoothed, and held back so a scene has time to play */
  shown: number;
  failed: boolean;
  stage: LoaderStage;
  /** which scene plays (null = none: plain counter only) */
  scene: LoaderScene | null;
  /** the scene has been built and drawn once */
  sceneReady: boolean;
  /** The loader has handed over: the arrival shot may start. */
  done: boolean;
  mark: (step: LoadStep) => void;
  fail: () => void;
  finish: () => void;
};

export const useLoad = create<LoadState>()((set, get) => ({
  progress: 0,
  shown: 0,
  failed: false,
  stage: "boot",
  scene: null,
  sceneReady: false,
  done: false,
  mark: (step) => {
    const at = STEPS.find((s) => s.step === step)!.at;
    if (at > get().progress) set({ progress: at });
  },
  fail: () => set({ failed: true }),
  finish: () => set({ done: true, stage: "world" }),
}));

export const markLoad = (step: LoadStep) => useLoad.getState().mark(step);
export const setStage = (stage: LoaderStage) => useLoad.setState({ stage });

const LAST_KEY = "resonance:loader";

/**
 * `?loader=` review flags, comma separated: a scene name, `slow` (stretch loading to
 * ~14 s) and `hold` (never finish), e.g. `?loader=torch,hold`.
 */
export const loaderFlags = () => (new URLSearchParams(window.location.search).get("loader") ?? "").split(",");

/**
 * Pick this visit's scene: `?loader=<scene>` forces one; reduced motion gets the
 * calmest (charging); otherwise random, never the same one twice in a row.
 */
export function pickScene(reducedMotion: boolean): LoaderScene {
  const forced = loaderFlags().find((f) => (LOADER_SCENES as string[]).includes(f));
  if (forced) return forced as LoaderScene;
  if (reducedMotion) return "pod";
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_KEY);
  } catch {}
  const pool = LOADER_SCENES.filter((s) => s !== last);
  const pick = pool[Math.floor(Math.random() * pool.length)];
  try {
    localStorage.setItem(LAST_KEY, pick);
  } catch {}
  return pick;
}

// Dev-only handle for automated checks (loader screenshots).
if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
  Object.assign(window, {
    __loadState: () => {
      const s = useLoad.getState();
      return { stage: s.stage, scene: s.scene, progress: s.progress, shown: +s.shown.toFixed(3), ready: s.sceneReady };
    },
  });
}
