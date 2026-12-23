import { colors } from "@/styles/tokens";
import type { CloudStyle } from "../holo/PointCloudHologram";

// The two hero holograms Aditya asked to compare (ideas #16, #19). Same engine
// (holo/PointCloudHologram.ts), two looks. Pick one with ?hero=myth or ?hero=dancer
// (default below); whichever loses can move to another district later.
//   myth:   the "LIKE" reference, a white depth-scan figure of points and threads, slow
//           expressive gestures, forming from her right hand
//   dancer: the same idea in the city's colours, dancing and pulsing with the beat

export type HeroFigureId = "myth" | "dancer";
export const DEFAULT_FIGURE: HeroFigureId = "myth";

/** Where the figure stands: on the stage's inner disc (districts/landmarks.ts). */
export const FIGURE_BASE_Y = 1.4;

/** The sound panel (holo/HoloMeters.ts) beside the figure: width (m), and where (figure frame, x = street's right). */
export const METERS = { width: 10, pos: [-9.5, 12, 9] as const, turn: 0.2 };

export const FIGURES: Record<HeroFigureId, { url: string; meters: boolean; style: Omit<CloudStyle, "reducedMotion"> }> = {
  myth: {
    url: "/models/holo-myth.glb",
    meters: true,
    style: {
      height: 26,
      points: 90_000,
      pointSize: 0.06,
      color: "#dfe9ff",
      intensity: 0.8,
      rows: { pitch: 0.3, depth: 0, snap: 1 },
      plexus: { local: 5000, localR: 0.035, long: 700, longR: [0.12, 0.35], limb: 600, alpha: 0.04 },
      density: [{ match: /Head(Top)?$/, scale: 0.35 }],
      beat: { glow: 0.3, size: 0.12, threads: 0.35 },
      twinkle: 0.3,
      clips: [
        { name: "reaching-out", loops: 2 },
        { name: "praying", loops: 2 },
        { name: "thinking", loops: 2 },
        // piano-playing is in the model too, but seated in mid-air it reads as a chair gone missing
      ],
      fade: 1.4,
      reveal: { from: "RightHand", seconds: 4.5 },
    },
  },
  dancer: {
    url: "/models/holo-dancer.glb",
    meters: false,
    style: {
      height: 25,
      points: 80_000,
      pointSize: 0.075,
      color: colors.ionCyan,
      color2: colors.pulseMagenta,
      intensity: 1.8,
      rows: { pitch: 0.45, depth: 0.25 },
      plexus: { local: 7000, localR: 0.04, long: 400, longR: [0.1, 0.3], limb: 400, alpha: 0.06 },
      density: [{ match: /Head(Top)?$/, scale: 0.35 }],
      beat: { glow: 0.6, size: 0.3, threads: 0.9 },
      twinkle: 0.2,
      clips: [
        { name: "hip-hop-dancing", loops: 1 },
        { name: "house-dancing", loops: 1 },
        { name: "samba-dancing", loops: 1 },
        { name: "hip-hop-dancing-1", loops: 1 },
        { name: "salsa-dancing", loops: 1 },
        { name: "wave-hip-hop-dance", loops: 2 },
        { name: "hip-hop-dancing-2", loops: 1 },
        { name: "house-dancing-1", loops: 1 },
        { name: "rumba-dancing", loops: 1 },
        { name: "hip-hop-dancing-3", loops: 1 },
      ],
      fade: 0.8,
      reveal: { from: "RightHand", seconds: 4 },
    },
  },
};

/** Which figure this visit shows (dev / review switch in the URL). */
export function chosenFigure(): HeroFigureId {
  if (typeof window === "undefined") return DEFAULT_FIGURE;
  const q = new URLSearchParams(window.location.search).get("hero");
  return q === "dancer" || q === "myth" ? q : DEFAULT_FIGURE;
}
