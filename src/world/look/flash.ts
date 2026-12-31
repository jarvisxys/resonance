import { uniform } from "three/tsl";

// A flash over the whole picture (Effects.tsx grade): lightning lighting up everything for a moment.
// 0 none .. ~0.6 a close strike. Whoever flashes keeps it to a few a second (portal/summon.ts).
export const sceneFlash = uniform(0);
