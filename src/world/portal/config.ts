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

/** Lyra's flight into the open portal (flight.ts), in seconds, and its places in the model frame
 *  (as SUMMON's). In: her repulsors spool up as she turns to the gate, she lifts off and climbs to
 *  hang before the portal, leans in with her arms swept back and shoots through its face (it dents
 *  as she nears and rings with ripples where she went through); the camera chases her up to the
 *  face, the throat pulls and it whites out into its light. Out (for now straight after; later,
 *  back from the social world): the portal throws her out, she brakes on her palms, drops onto the
 *  landing and the camera hands back. Tune here. */
export const FLIGHT = {
  /** the repulsors spinning up, her turn to the gate */
  spool: 0.9,
  /** the climb to the hover point: its time, and more for each metre she starts past `near` */
  rise: { dur: 2.3, perM: 0.04, near: 4 },
  /** hanging before the portal, leaning in, arms swept back */
  hover: 0.85,
  /** the dash: acceleration (m/s^2), and how far past the face she goes to wait (m) */
  dash: { accel: 22, past: 1.6 },
  /** the hover point: her origin's height, and its distance before the face: her start's, held
   *  between min and max (m) */
  at: { y: PORTAL.gate.h - 0.4, min: 3.2, max: 5.0 },
  /** after she is through: the camera pushes up to the face (s), stopping this far short of it
   *  (m); the lens opening; the white-out at the end (s) */
  follow: { dur: 1.5, stop: 0.32, fov: 84, white: 0.45 },
  /** in the light: where the inside trip will go (s) */
  hold: 0.6,
  /** out: the flight (s), her landing spot (x, z), the light clearing (s), the jets cutting out
   *  after touchdown (s) */
  out: { dur: 2.6, land: [0.4, -14.4] as [number, number], clear: 0.55, cut: 0.25 },
  /** her lean (rad): flying, dashing, braking */
  lean: { fly: 0.62, dash: 0.95, brake: -0.45 },
  /** glints in the jets: small and slow (a spark is drawn as a streak as long as it is fast, so
   *  fast ones read as white lines), born inside the plumes, never above the palms, dying in them:
   *  per second at full thrust, speed (m/s), spread round the jet (rad), size (m), life (s), air
   *  drag (it holds them slow), and how much of her own velocity they keep */
  sparks: { rate: 24, speed: [1.2, 2.8] as [number, number], spread: 0.35, size: [0.006, 0.012] as [number, number], life: [0.2, 0.45] as [number, number], drag: 4, carry: 0.6 },
  /** the veil's colour as it whites out: the core's light */
  white: "#f5eeff",
  /** the portal's light (fx/effects.ts) slides up to the face while she flies, above her path (she
   *  would fly through it at its rest place and turn white): lit from above and ahead, she keeps her
   *  shape against the portal */
  light: [0, PORTAL.gate.h + 3.4, -PORTAL.gate.y - 0.8],
  /** the shots (model frame). lift: off her start (x beside, y up, z back from the gate), drifting
   *  while she climbs, looking between her and the gate (`gate`: how far toward it); chase: behind
   *  her at the hover point, looking down the throat; out: from the steps on a longer lens,
   *  watching the face for the first `watch` of it, then circling round her left to `end`, behind
   *  her (off her landing spot), where the pilot camera takes over with its own lens */
  shots: {
    lift: { off: [-2.6, 1.1, -5.0], drift: [0.9, 2.0, 1.4], gate: 0.2, fov: 60 },
    chase: { off: [0.55, 0.75, -3.4], fov: 64 },
    out: { from: [-3.4, 3.3, -18.2], end: [-2.2, 1.3, 2.6], watch: 0.3, fov: 52 },
  },
};
