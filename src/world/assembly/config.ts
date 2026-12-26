// The Assembly District's live machines (district 4): every number the motion uses, in one
// place. Positions are in each building's own kit frame (x along the street, y up, -z toward
// the street side), as written by the Blender scene to anchors.json.

export const ASSEMBLY = {
  district: 4,
  model: "/models/assembly-rigs.glb",
  /** stop drawing and moving the rigs beyond this distance (m) from the district's centre */
  awake: 460,

  /** the rigs are lit like the baked city: sky fill + a warm top light + a cool rim */
  look: {
    fill: 0.42,
    key: 0.95,
    keyColor: "#ffb36a",
    rim: 0.35,
    rimColor: "#7fd8ff",
    /** emissive parts (sodium strips, status lights, the weld tip): Blender strength x this */
    glow: 0.3,
  },

  arm: {
    /** link lengths of the 6-axis arm at scale 1 (m), from the Blender rig */
    shoulder: 0.85,
    upper: 1.5,
    fore: 1.3,
    tool: 0.67,
  },

  armWorks: {
    scale: 1.6,
    /** the parts on the line (the rig is a 1.2 m frame at scale 1) */
    piece: 1.5,
    /** indexing conveyor: pieces move one pitch, then dwell while the arms work */
    pitch: 6,
    move: 2.6,
    dwell: 5.6,
    pieces: 5,
    /** pieces shrink away within this distance of the belt's ends (m) */
    fade: 1.4,
    /** arm k welds (sparks) or fastens (tool spins) */
    welders: [0, 2],
    /** the visitor's arm: tool speed (m/s) and the box it may reach, in the hall's frame */
    control: { speed: 1.8, rise: 1.4, minY: 1.15, maxY: 5.4, reach: 4.2 },
  },

  gym: {
    /** walking speed (m/s) and step length (m) at skill 0 and skill 1 */
    speed: [0.28, 1.15] as const,
    step: [0.2, 0.55] as const,
    /** falls per second at skill 0 (scaled by (1-q)^2) plus a floor at any skill */
    hazard: 0.85,
    hazardFloor: 0.015,
    /** training: progress per episode (scaled by what is left), and the visitor's boost */
    learn: 0.0045,
    boost: 10,
    boostTime: 30,
    /** a mastered policy holds this long (s), then a new generation starts from scratch */
    holdMastered: 50,
    restart: 0.06,
    /** episodes shown on the reward graph */
    window: 160,
    /** the canvas on the back screen (px) and how often it redraws (Hz) */
    canvas: [1024, 300] as const,
    redraw: 5,
  },

  crane: {
    /** trolley radius over the platform-2 roof (m), the roof's height, hoist and slew rates */
    trolley: 6.2,
    roof: 60.2,
    hoist: 1.6,
    slew: 0.075,
    dwell: 7,
    /** the slung section's underside below the slew ring with the hook fully up (m) */
    loadDrop: 4.6,
  },

  climbers: {
    /** the carriages ride the legs' outer corner chords between these heights (m) */
    range: [1.6, 23.5] as const,
    speed: 0.45,
    hop: 3.2,
    work: 4.5,
    armScale: 0.36,
  },

  charge: { liftSpeed: 1.3, wait: 3.5 },
  gallery: { spin: 0.22, pose: 7 },
  bazaar: { scale: 0.85 },
  exo: { suit: 1.3, fitters: 1.2 },
  /** display drones are drawn larger than life (1.6x) so they read from the street */
  clinic: { orbit: 1.6, rate: 0.45, prop: 70, scale: 1.6 },

  sparks: { max: 420, life: [0.25, 0.7] as const, speed: [1.2, 3.4] as const, size: 0.035, color: "#ffb45a", gain: 4.5 },

  /** where the visitor can stand to use a machine (F): boxes in the building's frame */
  zones: {
    Ab: { x: [-15.5, 15.5], z: [-15, -6] },
    Ac: { x: [-16.5, 16.5], z: [-17, -9] },
    Ah: { x: [-12.5, 2], z: [-14, -2.5] },
  },
} as const;
