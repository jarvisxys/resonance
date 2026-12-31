// Broadcast Spire's portal tower (district 7), in place of the old transmitter spire: a 124 m
// obelisk of cracked stone held by steel collars, a crystal at its top, a machined ring gate in an
// arch at its foot fed by energy cables, steps with a ramp up the middle, and a pair of signs
// "ENTER ADITYA'S SOCIAL WORLD" flanking them. The portal itself (summoned at the gate) and the
// social world come next.
//
// Blender: D:\RESONANCE_assets\blender\scripts\buildings\portal_tower.py -> public/models/tower-portal.glb.
// The model's frame (Blender's, before glTF turns it): x along the ring (ds), y toward the boulevard
// (ring z = PORTAL.z - y), up. The shapes below repeat the script's numbers so Lyra can drive on
// them (ground.ts): change both together.

export const PORTAL = {
  model: "/models/tower-portal.glb",
  /** Poly Haven CC0 tiling textures (rock: dark_rock, plate: metal_plate_02, paving:
   *  concrete_pavement), colour with roughness in alpha, mapped triplanar in tower.ts */
  textures: { rock: "/textures/portal/rock.webp", plate: "/textures/portal/plate.webp", paving: "/textures/portal/paving.webp" },
  // facing the gap between the bento corner and the noodle bar across the street (kit.ts); the
  // signs' road ends just off the boulevard (|z| < 9)
  district: 7,
  ds: 1.0,
  z: 41.5,

  // ---- the shapes Lyra drives on and around (model frame, metres)
  /** the landing before the gate, its height */
  floor: 2.0,
  /** the gate's footing (cradle, ring) ends at y0; the landing runs to the steps' top at y1 */
  landing: { y0: 12.0, y1: 15.5 },
  /** steps down from the landing to the street; the ramp lane up the middle, its curbs */
  steps: { n: 10, rise: 0.2, tread: 0.9, w: 9.0, ramp: 1.6, curb: 0.35, curbH: 0.18 },
  /** the stone parapets either side of the steps */
  parapet: { x0: 9.0, x1: 10.2, y0: 2.5 },
  /** the landing's block, a little wider than the parapets */
  landingBox: 11.5,
  /** the obelisk's plinth: an ellipse round the stone */
  plinth: { a: 14.85, b: 11.55 },
  /** the leaning shard on the right */
  shard: { x: 12, y: 1.5, a: 5.4, b: 4.7 },
  /** the gate's strut feet on the landing */
  struts: { x: 7.6, y: 12.2, hx: 0.8, hy: 0.9 },
  /** the signs: centres at (±x, y), each turned toward its own side of the road; plinth size */
  signs: { x: 12.0, y: 28.0, turn: 0.6, w: 7.4, d: 1.9 },
  /** boulders and crystal clusters: [x, y, radius] */
  rocks: [
    [-15.5, 6, 3.3], [-17.5, -3, 4.3], [-13, 16.5, 1.8], [15.8, 9.5, 2.5], [17.5, -6, 3.5], [-9, -12.5, 2.8], [8, -12.5, 3.0], [19, 3, 1.9], [-19, 9, 2.3],
    [-13.0, 13.5, 1.6], [14.6, 14.2, 1.3], [-17.0, 2.0, 2.0], [17.8, -1.5, 1.7], [-12.4, 21.5, 0.9], [9.0, -13.5, 1.3],
  ] as [number, number, number][],
  /** the gate: its axis height and depth (y), the ring's inner and outer radius */
  gate: { y: 10.6, h: 9.6, r: 6.35, R: 7.9 },
  /** heights: the stone's top, for the veins' climbing light */
  top: 124,

  colors: {
    vein: "#3fd8ff",
    glow: "#d8f2ff",
    crystal: "#6cc8f0",
    crystalCore: "#bff4ff",
    crystalM: "#ff4fb0",
    sign: "#ff3fa8",
    signC: "#5fe6ff",
  },
  /** the tiling textures' looks, as in the Blender previews (linear tints): repeat in metres,
   *  how much colour to keep (0 = grey), brightness, tint, bump strength */
  surfaces: {
    stone: { tile: 9, sat: 0.35, gain: 2.4, tint: [0.62, 0.74, 0.95], bump: 3 },
    steel: { tile: 2.9, sat: 0.4, gain: 0.9, tint: [0.55, 0.6, 0.68], bump: 1.5 },
    paint: { tile: 2.5, sat: 0, gain: 1.7, tint: [1.0, 0.56, 0.12], bump: 1.5 },
    paving: { tile: 4, sat: 1, gain: 0.9, tint: [0.42, 0.46, 0.55], bump: 1 },
  },
};

/** the summon (summon.ts), in seconds from F, and its places in the model's frame (glTF: x along,
 *  y up, z = -toward the boulevard). Tune here. */
export const SUMMON = {
  /** where F summons: on the landing, the steps and the ramp, or the street just before them */
  zone: { x: 9, y0: 11.8, y1: 30 },
  /** the storm gathering over the crystal: forming, and the strikes onto the crystal */
  storm: { form: 2.6, strikes: [0.9, 1.35, 1.75, 2.1, 2.45, 2.75, 3.05] },
  /** the energy pouring down the tower, the tower drinking it in: from the crystal's foot to the
   *  ground; lightning feeding the crystal (every so often, s), bolts racing down the faces with
   *  the front, strikes from the storm's edge onto it, arcs crawling round it */
  descend: { at: 3.2, end: 8.4, from: 158, to: -12, feed: [0.28, 0.5], race: [0.1, 0.22], side: [0.6, 1.2], crawl: [0.03, 0.06] },
  /** the ring igniting: its lamps from the top down, the cables surging, arcs at the plugs */
  ignite: { at: 8.4, end: 9.9 },
  /** the burst: opening (with an overshoot), the surge thrown out, settling */
  burst: { at: 9.9, open: 0.38, overshoot: 1.12, settle: 0.7, surge: 0.95 },
  /** the cinematic hands the camera back */
  camBack: 12.3,
  /** how long it stays open (s), and how far Lyra can go before it closes (m) */
  openFor: 150,
  leave: 110,
  close: 1.4,
  /** the open portal: a strike on the crystal every so often, arcs on its rim, mist rolling out */
  restrike: [7, 13] as [number, number],
  rimArcs: [0.6, 2.0] as [number, number],
  mistRate: 7,
  /** the cinematic's shots: camera and target (model frame) */
  shots: {
    up: { from: [-5.5, 2.1, -30], to: [0.5, 172, -3], fov: 72 },
    down: { from: [-9, 7, -40], fov: 66 },
    gate: { from: [3.2, 3.2, -30.5], to: [0, 8.6, -11], fov: 58 },
  },
};
