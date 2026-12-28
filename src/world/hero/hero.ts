// The hero beat (concept PDF, visitor flow 2-3): the arrival ends on the Docking Hub's
// giant hologram of Aditya's name and role, with Lyra in front, then the visitor chooses
// Explore / Loop line / Résumé. Shared numbers for the hologram, the arrival camera
// and the Probe, so they always agree. All in Docking Hub coordinates (district 0, s = 0).

export const HERO = {
  /** The hologram stands over the Docking Hub stage (districts/landmarks.ts), facing the street. */
  ds: 0,
  z: 20,
  /** Bottom of the picture above the floor, and its size (m). Top ends up ~35 m up. */
  base: 9,
  width: 46,
  height: 26,
  /** The projector lens on the stage. */
  lensH: 1.6,

  /** Where the arrival shot ends: looking across the street at the hologram (yaw pi/2 = +z). */
  endYaw: Math.PI / 2,
  endDist: 12,
  /** Portrait screens are narrow: pull back so the whole name fits. */
  endDistPortrait: 38,
  endPitch: 0.16,
  /** The point the camera settles on (between Lyra and the name). */
  focus: { z: 20, h: 13 },

  /** The build starts as the camera swings round toward it (arrival progress 0..1), and takes this long. */
  revealAt: 0.3,
  revealS: 3.4,
} as const;

/** How far into its opening clip the hero starts (s); the cinematic entry (comet/cinema.ts)
 *  sets it so the Watcher's arm is up, pointing at the sky, as the comet appears. */
export const HERO_CUE = { clipAt: 0 };
