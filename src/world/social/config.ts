// Aditya's social world: the place beyond Broadcast Spire's portal. Its own scene (stage.ts), drawn
// instead of the city while Lyra is inside, so none of the city's sky, fog or lights reach it.
//
// Its frame (metres): floor at y = 0, +z away from the portal she arrives through. The portal
// stands at the back of the plaza facing +z; behind it lies the tunnel she flies through to get
// here (only drawn on the way in and out). In front of it, six glass displays (one per social link,
// content/posts.ts) stand in an arc, a neon sign behind them, misty and lit from below by neon
// under a low cloud ceiling; out past them, banks of cloud round it all (the towers and the two
// big screens that stood there are kept, switched off: SOCIAL.towers, SOCIAL.bigScreens).

export type V3 = [number, number, number];

/** a big screen (SOCIAL.screens) */
export type ScreenSpec = { angle: number; r: number; y: number; w: number; video: { webm?: string; mp4?: string } | null; glow: V3 };

const deg = (d: number) => (d * Math.PI) / 180;

export const SOCIAL = {
  /** the portal she arrives through and leaves by: centre, radius (it faces +z) */
  gate: { x: 0, y: 2.95, z: -12, r: 2.25 },
  /** where she lands, coming out (x, z), and the spot the portal's prompt is offered from */
  land: [0, -6.6] as [number, number],
  gateZone: { r: 3.6 },
  /** how far she may drive from the plaza's middle (m) */
  plaza: { r: 34 },
  /** the displays: on an arc round (cx, cz) of radius r, at these angles from +z, each facing its
   *  middle; the glass (w x h x thickness) on a plinth (w x h x depth) */
  arc: { cx: 0, cz: -7, r: 13.5, angles: [-56, -33.6, -11.2, 11.2, 33.6, 56].map(deg) },
  display: { w: 2.0, h: 3.3, d: 0.11, plinth: { w: 2.6, h: 0.42, d: 0.82 } },
  /** waking as she nears (m): starts, full; the prompt to view it, in front of it within */
  wake: { far: 9, near: 3.5, prompt: 4.2 },
  /** the framed shot of a display: back from its face (m), height of the eye, of the aim; glide (s) */
  frame: { back: 4.6, eye: 1.95, aim: 2.15, glide: 0.9 },
  /** the neon sign behind the arc: centre, the letters' height, the slab behind them */
  sign: { z: 16.5, y: 6.0, text: "Aditya's Social World", size: 1.55, slab: [17, 3.4, 0.5] as V3 },
  /** the cloud ceiling's height and the haze */
  clouds: { y: 64 },
  /** the skyline of towers (skyline.ts): off for now, banks of cloud round the plaza instead;
   *  true (or ?towers=1 in the address; ?towers=0 the other way) brings it back */
  towers: false,
  /** the two big screens (below): off, he had them taken out (2027-01-01); true (or ?screens=1 in
   *  the address; ?screens=0 the other way) brings them back */
  bigScreens: false,
  /** the two big screens out in the cloud, facing the plaza (screens.ts): where (degrees round
   *  from +z, metres from the plaza's middle), the height of the bottom of the picture, its width
   *  (16:9); its clip (paths under public/, muted and looping; null: a placeholder plays); the
   *  light it throws on the cloud and the mist round it */
  screens: [
    { angle: 33, r: 84, y: 15, w: 30, video: null, glow: [0.8, 0.3, 1.0] },
    { angle: -39, r: 91, y: 12, w: 26, video: null, glow: [0.2, 0.7, 1.0] },
  ] as ScreenSpec[],
  /** the banks of cloud round it all (banks.ts): a ring from r0 to r1 (m), its tops near and far
   *  (m); the drifting mist between the plaza and the banks (half round the screens' feet, when
   *  they stand) */
  banks: { r0: 100, r1: 330, top: [24, 82] as [number, number] },
  drift: { n: 44, r: [46, 98] as [number, number], size: [18, 42] as [number, number] },
  fog: { color: "#0d0818", density: 0.011 },
  /** the floor: tile size; puddles (how much of it is mirror-wet) */
  floor: { tile: 1.6, puddles: 0.52 },
  /** drizzle: drops per second round the camera, how far round; ripples in the puddles */
  rain: { rate: 260, reach: 14, ripples: 0.9 },
  /** the mist banks drifting over the floor */
  mist: { n: 46, size: [5, 11] as [number, number] },
};

/** a switch in the address (?name=1 or ?name=0), or null when it does not say */
function asked(name: string) {
  const q = typeof location === "undefined" ? null : new URLSearchParams(location.search).get(name);
  return q === null ? null : q === "1";
}

/** whether the towers stand round the world: SOCIAL.towers, unless the address says (?towers=1/0) */
export function towersOn() {
  return asked("towers") ?? SOCIAL.towers;
}

/** whether the two big screens stand out in the cloud: SOCIAL.bigScreens, unless the address says
 *  (?screens=1/0) */
export function screensOn() {
  return asked("screens") ?? SOCIAL.bigScreens;
}

/** the tunnel behind the portal. Each layer of energy is an arch through the same two points on
 *  the floor (x = +-w), from the innermost (lowest) to the wall: whatever starts inside the tunnel
 *  (the camera, a ray bounced off its wet floor) sees each layer once, innermost first. Tops of the
 *  arches (m); its length behind the portal; how its colour runs from the far end to the exit. */
export const TUNNEL = {
  w: 4.4,
  tops: [5.0, 5.6, 6.2, 6.9, 7.6],
  layers: { high: 5, medium: 4, low: 3 },
  len: 78,
  /** the energy: streaks along it, twisting (turns per metre), flowing toward the exit (m/s, on
   *  top of her own speed), fibres; the smoke between; glow */
  twist: 0.011,
  flow: 6,
  glow: 0.17,
  smoke: 0.62,
  /** colours: violet at the far end (ref 03), blue, teal with gold at the exit (ref 04) */
  far: [0.45, 0.12, 0.95] as V3,
  mid: [0.1, 0.26, 0.95] as V3,
  near: [0.04, 0.72, 0.6] as V3,
  gold: [1.15, 0.72, 0.22] as V3,
  thread: [0.6, 0.72, 1.0] as V3,
  wall: [0.008, 0.006, 0.02] as V3,
  /** the light at the exit: its colour, and how far before it the tunnel starts to brighten (m) */
  exit: [1.25, 1.4, 1.6] as V3,
  exitGlow: 16,
};

/** the trip in: she flies the tunnel (cruise speed, slowing for the exit), out through the portal
 *  and down onto the plaza; timings (s) */
export const TRIP = {
  start: -64, // her z when it begins (m): the far end is at gate.z - TUNNEL.len
  cruise: 15,
  exitSpeed: 6.5,
  slowFrom: 26, // m before the portal she starts to slow
  height: 1.75,
  weave: { x: 0.45, y: 0.16 },
  clear: 0.5, // the white from the city clearing
  arrive: 1.5, // portal to touchdown
  settle: 1.3, // after touchdown, before the visitor takes over
  flash: 0.3,
  /** the camera: chasing (behind, up), lens; after the portal it rises to reveal the plaza */
  chase: { back: 3.7, up: 0.65, fov: 76 },
  reveal: { back: 5.2, up: 2.1, fov: 64 },
};

/** the way home: turn to the portal, lift, dive in, white */
export const HOME = { turn: 0.6, lift: 1.3, dive: 0.9, white: 0.35, hover: 0.9 };

/** a colour per platform (content/posts.ts platform names: its display's light), and one for
 *  anything else (its logo is the platform's own: logos.ts) */
export const PLATFORM: Record<string, { color: string }> = {
  LinkedIn: { color: "#4fa9ff" },
  GitHub: { color: "#b48cff" },
  YouTube: { color: "#ff4f6e" },
  X: { color: "#9fe8ff" },
  Instagram: { color: "#ff5fcf" },
  Blog: { color: "#ffb347" },
};
export const PLATFORM_OTHER = { color: "#6fe3f2" };

/** render layers: the plaza (also in its floor's mirror), the tunnel and the air (in the mirror
 *  only while she is in the tunnel), Lyra and her effects (always in the mirror) */
export const LAYER = { plaza: 0, tunnel: 1, lyra: 2 };
