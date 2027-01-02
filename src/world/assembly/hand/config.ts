// The giant hand of the Assembly District (district 4, window side): a 17 m robot hand that stands in a
// hatch in the deck, greets whoever comes near, and on F bows, lays its palm level with the deck, closes
// round Lyra and carries her down to the Robotics Lab.
//
//   config.ts   every number                       rig.json    bones and packing, written by web_pack.mjs
//   hand.json   sizes, poses, servos, clips, written by data.py from the same scripts Blender used
//   motion.ts   the servos that play a clip        rig.ts      the skeleton, its rams and hoses
//   model.ts    the surfaces and their light       ground.ts   what Lyra rolls on and bumps into there
//   ride.ts     the visit, moment by moment        shots.ts    its cameras
//   sound.ts    what it sounds like                state.ts    what the HUD and the city share
//   GiantHand.tsx  mounts it all                   ../../hud/HandHud.tsx  F, Esc, the floor's name
//
// Blender: D:\RESONANCE_assets\blender\scripts\hand\ (model: scene.py; for the site: web_geo.py,
// web_light.py, web_fit.py, web_pack.mjs; numbers: data.py). The model's frame there: +Y toward the
// boulevard, Z up, origin in the middle of the hatch; on the ring ds = -x and z = HAND.z + y.

export type V3 = readonly [number, number, number];
type Lamp = { color: string; power: number };
/** colour, roughness, metal; how readily its edges lose their paint and what shows then; grime; grain */
type Surface = { color: string; rough: number; metal: number; chip: number; bare: string; dirt: number; grain: number; coat: number };

const steel = "#717477";

export const HAND = {
  district: 4,
  /** the hatch's middle: along the ring from the district's centre, and across it */
  ds: 0,
  z: -30,
  model: "/models/giant-hand.glb",
  textures: {
    /** the printed words (signed distance), the lamps' light on the deck, grain, what metal mirrors */
    words: "/textures/hand/words.webp",
    street: "/textures/hand/street.webp",
    grain: "/textures/hand/grain.webp",
    mirror: "/textures/hand/mirror.webp",
  },

  /** the opening in the deck (hatch.py): x and y from..to, its cut corners; the coaming hides `under` of its edge */
  opening: { x: [-6.2, 5.6], y: [-6.6, 7.0], corner: 1.5, under: 0.4 },

  surfaces: {
    paint: { color: "#d1cec8", rough: 0.36, metal: 0, chip: 0.62, bare: "#6f7174", dirt: 0.55, grain: 0.5, coat: 0.25 },
    paint_g: { color: "#73777d", rough: 0.42, metal: 0, chip: 0.6, bare: "#6f7174", dirt: 0.4, grain: 0.5, coat: 0.15 },
    orange: { color: "#e77929", rough: 0.38, metal: 0, chip: 0.45, bare: "#6f7174", dirt: 0.5, grain: 0.5, coat: 0.2 },
    yellow: { color: "#e4ae27", rough: 0.45, metal: 0, chip: 0.85, bare: "#6f7174", dirt: 0.5, grain: 0.5, coat: 0.1 },
    gun: { color: "#414449", rough: 0.42, metal: 0.75, chip: 0.45, bare: "#95979c", dirt: 0.35, grain: 0.6, coat: 0 },
    steel: { color: "#aaacaf", rough: 0.33, metal: 1, chip: 0, bare: steel, dirt: 0.7, grain: 0.5, coat: 0 },
    chrome: { color: "#e0e2e6", rough: 0.1, metal: 1, chip: 0, bare: steel, dirt: 0.12, grain: 0, coat: 0 },
    rubber: { color: "#38393b", rough: 0.62, metal: 0, chip: 0, bare: steel, dirt: 0, grain: 1, coat: 0 },
    hose: { color: "#222224", rough: 0.44, metal: 0, chip: 0, bare: steel, dirt: 0, grain: 0.6, coat: 0 },
    print: { color: "#313234", rough: 0.5, metal: 0, chip: 0, bare: steel, dirt: 0.2, grain: 0, coat: 0 },
    print_w: { color: "#d4d3cd", rough: 0.5, metal: 0, chip: 0, bare: steel, dirt: 0.4, grain: 0, coat: 0 },
    glass: { color: "#1a1e27", rough: 0.08, metal: 0.2, chip: 0, bare: steel, dirt: 0, grain: 0, coat: 1 },
  } satisfies Record<string, Surface> as Record<string, Surface>,

  /** in the order of web_geo.py's LAMPS. beacon: turns while the hatch moves */
  lamps: {
    lamp: { color: "#ffad59", power: 3.2 },
    lamp_w: { color: "#e6f2ff", power: 3.6 },
    lamp_r: { color: "#ff4b33", power: 3 },
    sign: { color: "#ff7a1c", power: 1.3 },
    screen: { color: "#0b3a4c", power: 0.8 },
    beacon: { color: "#ff9a33", power: 4.2 },
  } satisfies Record<string, Lamp> as Record<string, Lamp>,

  look: {
    /** how bright the baked light shows; above `knee` a matt surface bends over toward `top`, so only
     *  what gives light or shines glows */
    lit: 1,
    knee: 0.42,
    top: 0.84,
    /** the mirrored city and sky on metal and paint */
    mirror: 1,
    /** the floodlights' highlights, and the brightest one: on round parts, and on level plates (a broad
     *  one would burn out to white) */
    floods: 1,
    glint: 6,
    glintFlat: 0.55,
    /** height of the fine bumps in paint and steel (mm) */
    bump: 1.1,
    /** the lamps' light on the deck */
    street: 1,
    /** how bright it and its lamps hang in the road's reflection */
    hung: 1,
    hungLamps: 1.15,
  },
  /** the brightest light the picture of its surroundings holds (web_mirror.mjs) */
  mirrorMax: 32,
  /** the floodlights (hatch.py, stage.py): x, y, height; where they point; watts; the cone (deg) */
  floods: {
    color: "#e6f3ff",
    at: [
      [-6.65, 5.1, 0.9, 6200],
      [6.05, 5.1, 0.9, 6200],
      [-6.65, -4.5, 0.9, 3600],
      [6.05, -4.5, 0.9, 3600],
      [-2.9, -7.05, 0.9, 2200],
      [2.3, -7.05, 0.9, 2200],
    ],
  },
  /** the deck the lamps' baked light covers, in the model's x and y (web_light.py GROUND) */
  street: { x: [-26, 26], y: [-16, 26] },
  /** nearer than this (m) every bolt is drawn; further off only the large pieces, and further than `still` it holds still */
  near: 75,
  still: 260,
  /** the forearm and the shaft end here (the ring's hull is 9 m deep; ring/RingWall.tsx LID lets them in) */
  bottom: -8.75,

  // ------------------------------------------------------------ what Lyra rolls on and bumps into (model x, y)
  /** the guard rail round the hatch, as the corners it turns at; its gate is where the deck leads in */
  rail: [[4.8, 8.7], [7.3, 6.2], [7.3, -5.8], [4.8, -8.3], [-5.4, -8.3], [-7.9, -5.8], [-7.9, 6.2], [-5.4, 8.7]],
  /** the console, and the plinths the letters stand on: x, y, how high */
  blocks: [
    { x: [2.33, 3.17], y: [9.0, 9.6], h: 1.4 },
    { x: [8.0, 17.1], y: [7.98, 9.48], h: 2.3 },
    { x: [-11.8, -8.0], y: [7.98, 9.48], h: 2.3 },
  ],
  /** the boarding deck: half its width, from..to, its height, and the run over which a wheel climbs its edge */
  deck: { x: 1.75, y: [7.3, 11.6], h: 0.13, ramp: 0.36 },
  /** the forearm, for the camera: where it stands, its radius, and the hand's above `top` */
  arm: { y: 3.9, r: 1.9, top: 8.5, hand: 3.2 },

  // ------------------------------------------------------------ the visit (ride.ts)
  watch: {
    /** it turns to her from this far off (m, from..fully), up to so many degrees, and leans over when she is near */
    from: [64, 46],
    turn: 34,
    lean: -8,
    close: [20, 11],
    /** how fast it follows (1/s), and never faster than (deg/s) */
    rate: 1.5,
    speed: 26,
    /** it greets her when she comes this near, and again once she has been this far away (m) */
    greet: 37,
    forget: 62,
    /** the visitor's camera lifts its gaze to keep its fingertips in sight: their height, from this far off (m),
     *  while it faces the hand (rad off, from..fully) */
    tip: 20.5,
    sight: [52, 42],
    facing: [1.15, 0.6],
    /** when in its greeting she waves back (s), if she is not racing past */
    wave: 2.3,
  },
  /** where F calls it: round the console and the deck's end */
  zone: { x: [-3.4, 5.2], y: [8.8, 14.6] },
  ride: {
    /** where she waits for it, how she goes on, and where she lets herself down again */
    wait: [0.35, 12.6],
    bridge: [0.04, 10.2],
    off: [0.05, 9.4],
    out: [0.2, 13.2],
    top: 4.6,
    /** moments of BOARD (s): she sets off as the bridge comes; it may not go in before she is over it */
    go: 5.95,
    over: 9.75,
    /** moments of BACK: she rolls off once the thumb is clear; the bridge waits for her */
    leave: 8.25,
    clear: 12.1,
    /** where she touches the palm, in the wrist's own axes (Blender's) */
    touch: [0, 6.35, -1.275],
    /** her turn to face the boulevard once she is on it (s) */
    spin: 1.0,
  },
  /** the veil between the city and the lab: its colour, and when it closes and opens (s of BOARD, BACK) */
  veil: { color: "#0b0c10", shut: [19.3, 20.7], open: [0.15, 1.5] },
} as const;
