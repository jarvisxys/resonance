// The Comms Array's contact landmark (district 9, window side): the Uplink, a 26 m ground-station
// antenna, and the message desk before it. Lyra rolls up to the desk, F opens the message form
// (hud/CommsHud.tsx, src/contact), and what is typed goes to Aditya as an email.
//
// At rest the antenna faces the boulevard. Opening the desk turns it to Earth; what the visitor types
// shows on the desk's screen; Send runs light up the cables and the tower, and the words leave the
// dish as a stream of light to India, which answers with a glow.
//
//   antenna.ts   the model, its baked light, its turning            deskScreen.ts  the live screen
//   stream.ts    light and words flying along a path                desk.ts        the prompt and camera
//   writer.ts    Lyra typing at the desk
//   uplink.ts    runs it all, moment by moment                      sound.ts       what it sounds like
//
// Blender: D:\RESONANCE_assets\blender\scripts\buildings\uplink_dish.py (model), uplink_bake.py (its
// light, the export). The model's frame there: +Y toward the boulevard, up Z; on the ring ds = -x and
// z = COMMS.z + y. In the GLB (y up) that is ds = -x, z = COMMS.z - z.

type V3 = [number, number, number];

export const COMMS = {
  district: 9,
  /** the antenna's axis on the ring: along it from the district's centre, and across */
  ds: 0,
  z: -38,
  model: "/models/uplink.glb",
  textures: {
    parked: "/textures/comms/dish-parked.webp",
    earth: "/textures/comms/dish-earth.webp",
    dish: "/textures/comms/dish-albedo.webp",
    deskLit: "/textures/comms/desk-lit.webp",
    desk: "/textures/comms/desk-albedo.webp",
    ground: "/textures/comms/ground.webp",
    /** fine grain for the paint and steel (shared with the portal tower) */
    grain: "/textures/portal/plate.webp",
  },
  /** sizes from the model (m): the elevation axis' height, the reflector's radius, its middle's
   *  distance from the axis, the desk's and the sign's places (ds, z from the axis), the sign's turn */
  size: { axis: 15.6, R: 13, vertex: 2.6, feed: 11.1, desk: 19, sign: { x: 9.6, y: 18, turn: 0.1 } },
  /** the street the baked light covers, in the model's x and y (uplink_bake.py GROUND) */
  ground: { x: [-34, 34], y: [-20, 34] },

  /** where it points (degrees: azimuth from Earth, elevation) at rest and when sending, and how long
   *  the turn takes each way (s); how long it waits after the visitor leaves before turning back */
  aim: { parked: [158, 38], earth: [0, 9.3], out: 5.2, back: 9, linger: 7 },

  /** where the desk's prompt is offered: centre (ds, z) and how near (m) */
  desk: { ds: 0, z: -17, r: 5 },
  /** framed shots, [ds, z, height] of the eye and of what it looks at. First the dish swinging to Earth,
   *  from out on the boulevard with Lyra rolling up to the desk below it: the eye drifts from `a` to `b`
   *  as the dish comes round. Not shown if the dish is already past `skip` of its turn; at `until` of it
   *  (or at any key) the camera goes on to the desk, in `settle` seconds */
  turn: {
    a: { eye: [11.5, -4.2, 2.1], look: [0.4, -40, 11.6] } as Record<"eye" | "look", V3>,
    b: { eye: [15.5, -7.4, 2.5], look: [3.6, -43, 13] } as Record<"eye" | "look", V3>,
    tallA: { eye: [8, 1, 2.6], look: [1.5, -40, 13] } as Record<"eye" | "look", V3>,
    tallB: { eye: [11, -2, 2.8], look: [4.2, -42, 14] } as Record<"eye" | "look", V3>,
    skip: 0.3,
    until: 0.82,
    settle: 1.9,
  },
  /** writing (over Lyra's shoulder, near enough to read the glass, the form on the right), and sending
   *  (from beside the tower, out to Earth) */
  write: { eye: [-1.65, -16.05, 2.35], look: [0.72, -19.4, 1.5] } as Record<"eye" | "look", V3>,
  /** the same on a portrait screen, where the form covers the lower part */
  writeTall: { eye: [-2.0, -11, 3.6], look: [0.1, -18.5, -1.4] } as Record<"eye" | "look", V3>,
  send: { eye: [28, -24, 7], look: [10, -64, 13.8] } as Record<"eye" | "look", V3>,

  /** Lyra at the keys (writer.ts): where she stands, [ds, z]; how fast she turns to set off (rad/s), and
   *  how far out before the keys she lines up with them (m). Her pace: probe/route.ts */
  writer: {
    ds: -0.2,
    z: -18.06,
    turn: 5.5,
    front: 1.5,
    /** a key press and how soon the hand is home again (s); how high a palm rests on a key, and hovers (m) */
    tap: 0.15,
    back: 1.1,
    palm: 0.035,
    hover: 0.045,
    /** how the hands tip to lie along the sloping top (rad); their own rest (forward, up, right of her) */
    tip: -0.35,
    rest: { x: 0.01, y: -0.09, z: 0.315 },
    /** the keyboard, from the model (uplink_dish.py on_top): the first key's middle along the ring, the
     *  step to the next, each row's offset; the top's near edge (z, height), its slope, the rows on it */
    keys: { x: -0.93, step: 0.125, offset: [0, 0.05, 0.03, 0], z: -18.47, h: 0.964, along: 0.9226, rising: 0.3858, first: 0.145, rise: 0.115 },
  },

  /** the sending, in seconds: the light running from the desk to the dish; the words leaving; their
   *  flight to Earth; then Earth's answer before the form comes back */
  time: { charge: 2.1, emit: 2.6, flight: 3.2, answer: 2.6, pan: 2.4 },

  /** where the message lands (degrees) */
  india: { lat: 21, lon: 78.5 },

  /** the desk's screen: what types itself there while nobody is writing */
  lines: [
    "Hi Aditya, I saw your world and I would like to",
    "Hi Aditya, I went through your portfolio and",
    "Hi Aditya, I liked what you built. Can we",
  ],

  colors: { signal: "#5fe6ff", warm: "#ffb36b", screen: "#04141c", text: "#8feaff", key: "#ff8a4c" },

  /** how the baked light is mixed on screen: gain on the two lit maps, the grain's bump, the light
   *  the lamps throw on the street */
  look: { lit: 3.1, bump: 0.05, ground: 0.55 },

  /** each material of the model: how metallic, how rough, how much grain. Its colour is in the bake */
  surfaces: {
    panel0: [0.05, 0.42, 0.4],
    panel1: [0.05, 0.46, 0.4],
    panel2: [0.05, 0.4, 0.4],
    white: [0.1, 0.48, 0.8],
    steel: [0.85, 0.42, 1],
    dark: [0.6, 0.45, 0.8],
    concrete: [0, 0.85, 1.6],
    orange: [0.1, 0.45, 0.8],
    polish: [1, 0.2, 0.2],
    rubber: [0, 0.7, 0.3],
  } as Record<string, V3>,

  /** each lamp of the model: its colour, how bright, and what it does: 0 steady, 1 carries the
   *  signal, 2 the slow red beacon, 3 neon */
  lamps: {
    glow: ["#8fe9ff", 1.5, 1],
    flood: ["#dcecff", 2.2, 0],
    window: ["#ffb46a", 1.15, 0],
    red: ["#ff2414", 6, 2],
    neon: ["#ff8a30", 2.1, 3],
    key: ["#ff8430", 1.6, 0],
  } as Record<string, [string, number, number]>,
};
