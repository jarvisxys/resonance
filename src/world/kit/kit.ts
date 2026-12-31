// The building kit (phase 3): hand-modelled Blender buildings that replace the seeded
// boxes, placed by hand rather than by the random layout.
//
// Each type is baked in Blender (D:\RESONANCE_assets\blender\scripts\buildings\bake_export.py)
// into one GLB plus three atlases:
//   lit     light falling on the surfaces (shop pools, neon spill), stored at half range
//   emit    what glows, Reinhard-encoded (e / (1 + e)) so HDR survives 8 bits
//   albedo  surface colour, so the site adds the same sky fill as the rest of the city
// The GLB has two materials: "body" (opaque) and "glow" (neon signs, drawn additively).
//
// Local frame of a model (metres): x along the street, y up, z across; the street front
// faces -z. On the tall side (+z) a model sits as is; `flip` turns it round for the window side.

export type KitKey =
  | "A" | "C" | "H" | "Da" | "Db" | "Ea" | "Eb" | "M" | "Ka" | "Kb" | "S"
  | "Wa" | "Wb" | "Wc" | "Wd" | "Na" | "Nb" | "Ra" | "Rb" | "G"
  | "Ta" | "Tb" | "Tc" | "Pa" | "Pb" | "Oa" | "Ob" | "La" | "Lb"
  | "Fa" | "Ua" | "Ub" | "Xa" | "Xb" | "Ia" | "Ib" | "Va" | "Qa" | "Qb"
  | "Ya" | "Yb" | "Za" | "Zb" | "Ba" | "Bb" | "Bc"
  | "Ja" | "Jb" | "Jc" | "Jd" | "Je" | "Jf" | "Jg"
  | "Ca" | "Cb" | "Cc" | "Cd" | "Ce" | "Cf" | "Cg" | "Ch" | "Ci" | "Cj"
  | "Ga" | "Gb" | "Gc" | "Gd" | "Ge" | "Gf" | "Gg" | "Gh"
  | "Ha" | "Hb" | "Hc" | "Hd" | "He" | "Hf" | "Hg" | "Hh"
  | "Aa" | "Ab" | "Ac" | "Ad" | "Ae" | "Af" | "Ag" | "Ah";

/** A solid part, in the model's local frame: x and z ranges, height from the floor. */
type LocalBox = { x: [number, number]; z: [number, number]; h: number };

type KitType = {
  name: string;
  model: string;
  lit: string;
  emit: string;
  albedo: string;
  /** what the Probe and the camera collide with */
  boxes: LocalBox[];
  /** seeded buildings overlapping this area are left out (includes the pavement props) */
  clear: { x: [number, number]; z: [number, number] };
};

const files = (k: string) => ({
  model: `/models/kit-${k}.glb`,
  lit: `/textures/kit/${k}-lit.webp`,
  emit: `/textures/kit/${k}-emit.webp`,
  albedo: `/textures/kit/${k}-albedo.webp`,
});

export const KIT_TYPES: Record<KitKey, KitType> = {
  // style A "Halo": dark glass tower on a lived-in podium, portrait screen, halo crown
  A: {
    name: "Halo tower",
    ...files("a"),
    boxes: [
      { x: [-10, 10], z: [-8.5, 8.5], h: 8.5 }, // podium
      { x: [-7.5, 7.5], z: [-6.5, 6.5], h: 48.4 }, // lower shaft
      { x: [-6.3, 6.3], z: [-5.5, 5.5], h: 84 }, // upper shaft
      { x: [-8.75, -7.65], z: [-1.6, 2.6], h: 100 }, // spine blade
    ],
    clear: { x: [-11.5, 11.5], z: [-14.5, 11] },
  },
  // style C "Stack": offset blocks, flats, offices, framed vertical neon, rooftop billboard
  C: {
    name: "Stack block",
    ...files("c"),
    boxes: [
      { x: [-9, 9], z: [-6.5, 6.5], h: 5 }, // shops
      { x: [-8.5, 8.5], z: [-6, 6], h: 20 }, // flats
      { x: [-9.5, 5.5], z: [-7.6, 6], h: 32 }, // offset block
      { x: [-3.55, 7.95], z: [-5, 5], h: 50 }, // office tower
    ],
    clear: { x: [-10.5, 18.5], z: [-13, 7.5] },
  },
  // Docking Hub signature (idea #27): twin gate towers that lean together, holding the
  // Halo ring in front of the docking lift so the hologram's head sits inside it. Modelled
  // in hub coordinates (origin = hub centre, z = across), so it is placed at ds 0, z 0.
  H: {
    name: "Twin towers and Halo",
    ...files("h"),
    boxes: [
      { x: [-28, -16], z: [34, 54], h: 131 }, // west tower (the taller)
      { x: [16, 28], z: [34, 54], h: 123 }, // east tower
    ],
    clear: { x: [-34, 34], z: [26, 60] },
  },
  // D "Neon walk-up": shops under a lit canopy, dense windows, cut corner with a blade,
  // a screen bay, set-back planted top, rooftop billboard. a: 6 floors, b: 9.
  Da: {
    name: "Neon walk-up (6 floors)",
    ...files("da"),
    boxes: [{ x: [-7, 7], z: [-6, 6], h: 24.5 }],
    clear: { x: [-8.5, 8.5], z: [-9, 6.5] },
  },
  Db: {
    name: "Neon walk-up (9 floors)",
    ...files("db"),
    boxes: [{ x: [-7, 7], z: [-6, 6], h: 34 }],
    clear: { x: [-8.5, 8.5], z: [-9, 6.5] },
  },
  // E "Slim fin tower": pale ceramic fins over dark glass, sky lobby, light ring crown,
  // podium with a wide screen. a: 8 floors (~39 m with the crown), b: 11 (~49 m).
  Ea: {
    name: "Fin tower (8 floors)",
    ...files("ea"),
    boxes: [
      { x: [-7.5, 7.5], z: [-6.5, 6.5], h: 9.3 }, // podium
      { x: [-6, 6], z: [-5.5, 5.5], h: 39 }, // tower and crown
    ],
    clear: { x: [-8.5, 8.5], z: [-9, 7.5] },
  },
  Eb: {
    name: "Fin tower (11 floors)",
    ...files("eb"),
    boxes: [
      { x: [-7.5, 7.5], z: [-6.5, 6.5], h: 9.3 },
      { x: [-6, 6], z: [-5.5, 5.5], h: 49 },
    ],
    clear: { x: [-8.5, 8.5], z: [-9, 7.5] },
  },
  // M "Night market hall": three frosted barrel vaults, gables to the street, six stalls.
  M: {
    name: "Night market hall",
    ...files("m"),
    boxes: [{ x: [-17.1, 17.1], z: [-7.5, 7.5], h: 8.8 }],
    clear: { x: [-18, 18], z: [-10, 8] },
  },
  // K "Kiosk": rounded ceramic pod, serving window, lit canopy, roof sign. a tickets, b udon.
  Ka: {
    name: "Ticket kiosk",
    ...files("ka"),
    boxes: [{ x: [-2.2, 2.2], z: [-1.5, 1.5], h: 3 }],
    clear: { x: [-2.8, 2.8], z: [-2.8, 1.8] },
  },
  Kb: {
    name: "Udon kiosk",
    ...files("kb"),
    boxes: [{ x: [-2.2, 2.2], z: [-1.5, 1.5], h: 3 }],
    clear: { x: [-2.8, 2.8], z: [-2.8, 1.8] },
  },
  // Origin Quarters landmark (idea #29): the sakura shop, two cherry trees, garden pad
  S: {
    name: "Sakura shop",
    ...files("s"),
    boxes: [
      { x: [-3.7, 3.7], z: [-3.2, 3.2], h: 8.6 }, // the shop
      { x: [4.6, 5.4], z: [-3.8, -3.0], h: 5 }, // big trunk
      { x: [-5.7, -4.9], z: [2.2, 3.0], h: 5 }, // back trunk
    ],
    clear: { x: [-12, 12], z: [-11.5, 9] },
  },
  // ---------------------------------------------------------------- Origin Quarters (warm, lived-in)
  // W "Origin walk-up": family shop under an awning, flats with balconies and washing, an open
  // steel stair up the -x side, roof garden / solar / laundry. a 3 floors over the shop (bakery),
  // b 4 (books & tea), c 5 (florist, bathhouse blade), d 4 (izakaya).
  Wa: walkUp("wa", "Walk-up, bakery (3 floors)", 14.1),
  Wb: walkUp("wb", "Walk-up, books & tea (4 floors)", 17.1),
  Wc: walkUp("wc", "Walk-up, florist (5 floors)", 20.1),
  Wd: walkUp("wd", "Walk-up, izakaya (4 floors)", 17.1),
  // N "Terrace block": deep balconies with timber soffits and trailing green, a planted terrace
  // partway up, roof garden; podium with a library lobby, a grocer and a community screen.
  Na: terrace("na", "Terrace block (8 floors)", 30.4),
  Nb: terrace("nb", "Terrace block (10 floors)", 36.8),
  // R "Ring home": a family house on its lot with a front yard (window side). a cantilever, b gable.
  Ra: {
    name: "Ring home, cantilever",
    ...files("ra"),
    boxes: [{ x: [-4.6, 4.6], z: [-3.9, 4], h: 6.4 }],
    clear: { x: [-5.2, 5.2], z: [-5.8, 5.7] },
  },
  Rb: {
    name: "Ring home, gable",
    ...files("rb"),
    boxes: [{ x: [-4.1, 4.1], z: [-2.6, 4.1], h: 7 }],
    clear: { x: [-5.2, 5.2], z: [-5.8, 5.7] },
  },
  // G "Pocket garden": koi pond and bridge, a red maple, shade trees, wisteria pergola, lamps
  G: {
    name: "Pocket garden",
    ...files("g"),
    boxes: [
      { x: [4, 8], z: [10.6, 13.4], h: 3 }, // pergola
      { x: [2.7, 3.7], z: [-14, -13.2], h: 1.9 }, // vending machine
      ...[[7.5, 10.5], [-7, -9], [7.8, -11.5], [-7.8, 4.5], [6.9, 4.4]].map(([x, z]) => ({
        x: [x - 0.3, x + 0.3] as [number, number],
        z: [z - 0.3, z + 0.3] as [number, number],
        h: 3,
      })), // tree trunks
    ],
    clear: { x: [-11.5, 11.5], z: [-15.5, 15.5] },
  },
  // ---------------------------------------------------------------- Signal Core (glass and light)
  // T "Signal tower", forms from the 16-tower sheet (idea #37): pale plates over dark glass,
  // cyan floor lines. a Blade (sloped foot, lit spine, crown blade), b Honeycomb (hexagon cells
  // in beams), c Leaf crown (plates tilting open toward a flared crown).
  Ta: {
    name: "Signal tower, Blade",
    ...files("ta"),
    boxes: [
      { x: [-6.6, 6.6], z: [-6.5, 5.6], h: 98.5 }, // shaft, fins, sloped roof
      { x: [-6, 12], z: [-9, 6], h: 30 }, // the sloped foot
      { x: [6, 6.7], z: [-2, 5.6], h: 108 }, // crown blade
    ],
    clear: { x: [-8, 13], z: [-14, 7] },
  },
  Tb: {
    name: "Signal tower, Honeycomb",
    ...files("tb"),
    boxes: [{ x: [-7.6, 7.6], z: [-7.1, 6.3], h: 108 }],
    clear: { x: [-9, 9], z: [-11, 7.5] },
  },
  Tc: {
    name: "Signal tower, Leaf crown",
    ...files("tc"),
    boxes: [
      { x: [-9.4, 9.4], z: [-9, 9.4], h: 8 }, // podium
      { x: [-9, 9], z: [-9, 9], h: 83 }, // core and leaves
    ],
    clear: { x: [-11, 11], z: [-12.5, 10.5] },
  },
  // P "Screen podium": glass podium on the street, LED media walls, a cafe / robot showroom
  Pa: podium("pa", "Screen podium, cafe", 9.2),
  Pb: podium("pb", "Screen podium, showroom", 7.2),
  // O "Lab office": rounded glass tower in white sunshade bands, sky garden, drone pad
  Oa: office("oa", "Lab office (10 floors)", 47.6),
  Ob: office("ob", "Lab office (15 floors)", 66.6),
  // L "Research pavilion" (window side): a vault lab, b drum lab
  La: {
    name: "Research pavilion, vault",
    ...files("la"),
    boxes: [{ x: [-10, 10], z: [-5, 5], h: 8 }],
    clear: { x: [-10.5, 10.5], z: [-7, 5.5] },
  },
  Lb: {
    name: "Research pavilion, drum",
    ...files("lb"),
    boxes: [{ x: [-6.6, 6.6], z: [-6.6, 6.6], h: 8.5 }],
    clear: { x: [-9.5, 9.5], z: [-10, 9.5] },
  },
  // ---------------------------------------------------------------- Foundry Bays (workshops and machines)
  // F the builder's tower: the user's favourite comic-film tower, built close to the reference
  // model (sweep, tongue platform, lit rings, emblem, scooped blade top), on a tiered podium.
  Fa: {
    name: "Builder's tower",
    ...files("fa"),
    boxes: [
      { x: [-14.5, 36.7], z: [-20, 17.9], h: 16 }, // tiered podium
      { x: [-11.5, 33.7], z: [-18.5, 14.9], h: 48 }, // foot of the sweep
      { x: [3, 33.7], z: [-11.5, 14.9], h: 84 },
      { x: [15, 33.7], z: [-11.5, 15.8], h: 120 }, // habitat, scoop, blade
    ],
    clear: { x: [-21.5, 37.7], z: [-23, 19] },
  },
  // U "Workshop": a sawtooth shed, b barrel-roof hangar with a crane runway and a lean-to
  Ua: {
    name: "Workshop, sawtooth",
    ...files("ua"),
    boxes: [{ x: [-11, 11], z: [-7, 7], h: 11.6 }],
    clear: { x: [-14, 12], z: [-10, 9] },
  },
  Ub: {
    name: "Workshop, hangar",
    ...files("ub"),
    boxes: [
      { x: [-10, 10], z: [-8, 8], h: 14 },
      { x: [10, 14.5], z: [-6, 7], h: 5.4 }, // lean-to office
    ],
    clear: { x: [-12, 15], z: [-14, 9] },
  },
  // X "Machine works": a machine hall with flues and docks, b goliath crane yard
  Xa: {
    name: "Machine hall",
    ...files("xa"),
    boxes: [
      { x: [-14, 14], z: [-9, 9], h: 15 },
      { x: [-1, 14], z: [-11.6, -9], h: 1.2 }, // dock apron
      { x: [-11, -6], z: [5, 7], h: 22 }, // flues
    ],
    clear: { x: [-15, 16.5], z: [-12.5, 10] },
  },
  Xb: {
    name: "Crane yard",
    ...files("xb"),
    boxes: [
      { x: [-11.7, -10.3], z: [-9, 9], h: 17 }, // crane legs
      { x: [10.3, 11.7], z: [-9, 9], h: 17 },
      { x: [-9.7, -7.3], z: [1, 9.5], h: 7.8 }, // container stack
    ],
    clear: { x: [-14.5, 14.5], z: [-12, 12] },
  },
  // I "Maker loft": converted brick factories (a diner + fire escape, b arches + roof glass box)
  Ia: {
    name: "Maker loft, diner",
    ...files("ia"),
    boxes: [{ x: [-7, 7], z: [-6.5, 6.5], h: 27.5 }],
    clear: { x: [-8, 8], z: [-9, 7] },
  },
  Ib: {
    name: "Maker loft, glass box",
    ...files("ib"),
    boxes: [{ x: [-7.5, 7.5], z: [-7, 7], h: 31.5 }],
    clear: { x: [-10.5, 8.5], z: [-10.5, 7.5] },
  },
  // V "Test yard": drone cage, robot dogs, track, booth, fence (window side)
  Va: {
    name: "Robot test yard",
    ...files("va"),
    boxes: [
      { x: [-17, -11], z: [11.5, 14], h: 2.8 }, // control booth
      { x: [10.5, 22.5], z: [3.5, 13.5], h: 8 }, // drone cage
      { x: [-24, 24], z: [14.9, 15.1], h: 2.4 }, // fence
      { x: [23.9, 24.1], z: [-15, 15], h: 2.4 },
      { x: [-24.1, -23.9], z: [-15, 15], h: 2.4 },
    ],
    clear: { x: [-25, 25], z: [-16, 16] },
  },
  // Q "Store block", after the four-block sketch sheet: a robot clinic, b display block
  Qa: {
    name: "Robot clinic",
    ...files("qa"),
    boxes: [{ x: [-6, 6], z: [-5, 5], h: 8.6 }],
    clear: { x: [-7.6, 6.5], z: [-5.5, 6.6] },
  },
  Qb: {
    name: "Display block",
    ...files("qb"),
    boxes: [{ x: [-6.3, 6.3], z: [-5, 5], h: 9.9 }],
    clear: { x: [-8, 7], z: [-8, 5.5] },
  },
  // ---- Archive Vault (achievements). One of each, no repeats.
  // Y "The Stacks": the district's one tall tower, basalt slabs round a glass core of lit stacks
  Ya: {
    name: "The Stacks",
    ...files("ya"),
    boxes: [
      { x: [3.6, 12], z: [-6, 7.5], h: 84 }, // left slab (seen from the street)
      { x: [-12, -3.6], z: [-7.5, 6], h: 76 }, // right slab
      { x: [-3.6, 3.6], z: [-5, 5], h: 90 }, // glass core and lantern
    ],
    clear: { x: [-15.5, 15.5], z: [-13, 9.5] },
  },
  // Y "Hall of Records": colonnade, frieze and steps in front of the tower
  Yb: {
    name: "Hall of Records",
    ...files("yb"),
    boxes: [
      { x: [-13, 13], z: [-3, 7.2], h: 15.6 },
      { x: [-14, 14], z: [-8.4, -2.4], h: 14.6 },
      { x: [-15, 15], z: [-10, 7.2], h: 1.2 },
    ],
    clear: { x: [-15.5, 15.5], z: [-10.5, 7.5] },
  },
  // Z "Trophy Gallery": five boxes stacked off-centre on bands of light, the trophy window
  Za: {
    name: "Trophy Gallery",
    ...files("za"),
    boxes: [
      { x: [-7, 13], z: [-8, 8], h: 13 },
      { x: [-13, 6], z: [-6, 9], h: 20 },
      { x: [-4, 12], z: [-7, 6], h: 27 },
      { x: [-10, 4], z: [-5, 8], h: 34 },
    ],
    clear: { x: [-14, 14], z: [-9, 10] },
  },
  // Z "Medal Wheel": two pylons carrying a turning wheel of medals over a small hall
  Zb: {
    name: "Medal Wheel",
    ...files("zb"),
    boxes: [
      { x: [-9.2, 9.2], z: [-4.2, 6.2], h: 5 },
      { x: [-9.3, -7.1], z: [-0.3, 2.3], h: 30 },
      { x: [7.1, 9.3], z: [-0.3, 2.3], h: 30 },
      { x: [-8.2, 8.2], z: [-1.2, 0.2], h: 25.7 },
    ],
    clear: { x: [-10, 10], z: [-5, 7] },
  },
  // B, the window side: the reflecting pavilion, the records shop, the observatory
  Ba: {
    name: "Reflecting pavilion",
    ...files("ba"),
    boxes: [
      { x: [-18, 18], z: [-11, 11], h: 0.6 },
      { x: [-17, 7], z: [-6, 9.5], h: 4.6 },
    ],
    clear: { x: [-20, 18.7], z: [-11.5, 11.5] },
  },
  Bb: {
    name: "Records & books",
    ...files("bb"),
    boxes: [{ x: [-7, 7], z: [-5.5, 5.5], h: 8.8 }],
    clear: { x: [-8.3, 7.6], z: [-8.5, 6] },
  },
  Bc: {
    name: "Observatory",
    ...files("bc"),
    boxes: [
      { x: [-5.5, 5.5], z: [-5.5, 5.5], h: 3 },
      { x: [-4.1, 4.1], z: [-4.1, 4.1], h: 11.2 },
    ],
    clear: { x: [-6, 6], z: [-9.5, 6] },
  },
  // ---- Academy Terraces (education): a green campus, one of each.
  // J a lecture hall under a sloping lawn roof, b library drum, c knowledge tower (the one tall),
  // d greenhouse lab, e study pods, f campus cafe, g amphitheatre facing the window
  Ja: {
    name: "Lecture hall",
    ...files("ja"),
    boxes: [
      { x: [-14.5, 14.5], z: [-7, 9], h: 6.6 }, // auditorium under the sloping lawn roof
      { x: [-14.5, 14.5], z: [1, 9], h: 12.3 },
      { x: [-14.5, 14.5], z: [5, 9], h: 18 },
    ],
    clear: { x: [-15, 15], z: [-10, 11.3] },
  },
  Jb: {
    name: "Library drum",
    ...files("jb"),
    boxes: [{ x: [-10.7, 10.7], z: [-10.7, 10.7], h: 16.6 }],
    clear: { x: [-11.7, 11.7], z: [-13, 11.7] },
  },
  Jc: {
    name: "Knowledge tower",
    ...files("jc"),
    boxes: [{ x: [-6, 6], z: [-6, 6], h: 65 }],
    clear: { x: [-7, 7], z: [-8.7, 7] },
  },
  Jd: {
    name: "Greenhouse lab",
    ...files("jd"),
    boxes: [{ x: [-12.4, 12.4], z: [-6.4, 6.4], h: 8.5 }],
    clear: { x: [-13, 13], z: [-8, 7] },
  },
  Je: {
    name: "Study pods",
    ...files("je"),
    boxes: [{ x: [-13, 13], z: [-7, 7], h: 3.4 }],
    clear: { x: [-14.3, 13.5], z: [-8.6, 8.8] },
  },
  Jf: {
    name: "Campus cafe",
    ...files("jf"),
    boxes: [{ x: [-6.8, 6.8], z: [-5, 5.3], h: 5 }],
    clear: { x: [-7.5, 7.5], z: [-6.8, 5.8] },
  },
  Jg: {
    name: "Amphitheatre",
    ...files("jg"),
    boxes: [
      { x: [-15, 15], z: [-10, 5], h: 2.8 },
      { x: [-5.4, 5.4], z: [7.8, 8.6], h: 7.8 },
    ],
    clear: { x: [-15.5, 15.5], z: [-10.6, 13.8] },
  },
  // Broadcast Spire (district 7): the cyber display buildings (idea #36), one of each
  Ca: {
    name: "LED-skin tower",
    ...files("ca"),
    // widened 1.5x in both directions (2026-12-30; building_c_cyber.py LED_SCALE)
    boxes: [
      { x: [-15, 15], z: [-12, 12], h: 7 }, // podium
      { x: [-12, 12], z: [-9, 9], h: 92.6 }, // the LED shaft and crown
    ],
    clear: { x: [-15.5, 15.5], z: [-14.8, 12.5] },
  },
  Cb: {
    name: "Screen stack",
    ...files("cb"),
    boxes: [
      { x: [-7, 7], z: [-3.8, 5.2], h: 29 },
      { x: [-7, -0.6], z: [0, 5.2], h: 34.2 },
      { x: [2.4, 6.8], z: [-3.2, 1.2], h: 34 },
    ],
    clear: { x: [-7.5, 7.5], z: [-5.5, 5.5] },
  },
  Cc: {
    name: "Oasis",
    ...files("cc"),
    boxes: [
      { x: [-8.3, 10.7], z: [-7.3, 7.7], h: 4.7 }, // shops under the lower balcony
      { x: [-5.1, 7.1], z: [-2.7, 7.1], h: 19.5 }, // the tower
      { x: [-6.2, -3], z: [-1.8, 1.4], h: 18.3 }, // the lift
      { x: [-10.9, -5.6], z: [-5.6, 4.4], h: 9.4 }, // the canopy
    ],
    clear: { x: [-11.5, 11.5], z: [-9.5, 8.5] },
  },
  Cd: {
    name: "Voxel block",
    ...files("cd"),
    boxes: [
      { x: [-13, 13], z: [-10, 10], h: 0.5 },
      { x: [7, 12.5], z: [-6, 2], h: 41.5 },
      { x: [6.4, 13.2], z: [-6.6, -1], h: 34.5 },
      { x: [-1, 6], z: [-1, 8], h: 62.5 },
      { x: [-9, -1.6], z: [2, 9.5], h: 47.5 },
      { x: [-11.6, -2.4], z: [-9.6, -0.9], h: 39.5 },
      { x: [-13.5, 14.5], z: [-4.7, -1.8], h: 16.2 }, // the train viaduct
    ],
    clear: { x: [-14.5, 15], z: [-10.5, 10.5] },
  },
  Ce: {
    name: "Rain tower",
    ...files("ce"),
    boxes: [
      { x: [-7.3, 6.5], z: [-4.4, 5.5], h: 28.2 },
      { x: [5.5, 9], z: [-3, 4], h: 4 }, // garage
      { x: [-4.7, 1.7], z: [-2.2, 4.2], h: 34.5 }, // ring sign mast
    ],
    clear: { x: [-9.5, 19.5], z: [-8, 6.5] },
  },
  Cf: {
    name: "Gas & market",
    ...files("cf"),
    boxes: [
      { x: [-11, 18], z: [-6.5, 6.5], h: 0.3 },
      { x: [3, 10], z: [-3, 4], h: 36 }, // tower and drum sign
      { x: [2, 11.3], z: [-5.8, 4], h: 10 }, // roof bar deck and Metro box
      { x: [10.7, 17.7], z: [-5.2, 3.2], h: 4.6 }, // diner
      { x: [-10.5, 3], z: [-5, 6], h: 16.4 }, // market and gas deck
    ],
    clear: { x: [-11.5, 18.5], z: [-7.5, 7] },
  },
  Cg: {
    name: "Pharm",
    ...files("cg"),
    boxes: [
      { x: [-7, 7.5], z: [-7.2, 6], h: 0.6 },
      { x: [-3, 6.6], z: [-5.4, 5.4], h: 10.5 },
      { x: [-1.3, 5.3], z: [-4, -2], h: 14 }, // the board and the cross
      { x: [-6.6, -2.4], z: [-5.4, 5.6], h: 5.9 }, // terrace and stair
    ],
    clear: { x: [-7.5, 8], z: [-8, 6.5] },
  },
  Ch: {
    name: "Bento corner",
    ...files("ch"),
    boxes: [
      { x: [-6.2, 5.6], z: [-6.4, 5.4], h: 0.7 },
      { x: [-5.3, 5.3], z: [-5.2, 5.3], h: 12.2 },
      { x: [-5.9, -4.7], z: [-4, -3.4], h: 10.3 }, // pink sign
    ],
    clear: { x: [-6.5, 7], z: [-7.2, 6] },
  },
  Ci: {
    name: "Club",
    ...files("ci"),
    boxes: [
      { x: [-8.4, 8.6], z: [-6, 5.4], h: 1 },
      { x: [2.3, 8.3], z: [-3.5, 5.1], h: 11.2 },
      { x: [-8.1, 2.9], z: [-2.7, 5.1], h: 9.5 },
    ],
    clear: { x: [-9, 9], z: [-7, 6] },
  },
  Cj: {
    name: "Noodle bar",
    ...files("cj"),
    boxes: [
      { x: [-6.4, 6.6], z: [-6.2, 5.6], h: 0.9 },
      { x: [-6.4, 3], z: [-2.4, 5.4], h: 10.6 },
      { x: [2.6, 6], z: [-4.6, 5], h: 5.1 }, // the outside stair
    ],
    clear: { x: [-7, 7], z: [-7, 6] },
  },
  // Resonance Core (district 8): the music quarter round the Resonance Lantern, one of each
  Ga: {
    name: "Resonance Lantern",
    ...files("ga"),
    boxes: [
      { x: [-12.2, 12.2], z: [-14, 14], h: 1.2 }, // the hex plinth
      { x: [-5.2, 5.2], z: [-5.2, 5.2], h: 120 }, // the lattice core, crown and finial
      { x: [-12.3, 12.3], z: [-12.3, 12.3], h: 76 }, // ribbons and platforms
    ],
    clear: { x: [-15, 15], z: [-15, 15] },
  },
  Gb: {
    name: "Echo Hall",
    ...files("gb"),
    boxes: [
      { x: [-17, 17], z: [-9, 9], h: 1.5 }, // the steps
      { x: [-16.2, 16.2], z: [-5, 9], h: 13.5 },
    ],
    clear: { x: [-17.5, 17.5], z: [-9.5, 10] },
  },
  Gc: {
    name: "Bassline",
    ...files("gc"),
    boxes: [
      { x: [-8.5, 8.5], z: [-7, 7], h: 0.4 },
      { x: [-7.5, 7.5], z: [-6.4, 6.5], h: 26 },
    ],
    clear: { x: [-9, 9], z: [-8, 7.5] },
  },
  Gd: {
    name: "Fork towers",
    ...files("gd"),
    boxes: [
      { x: [-8, 8], z: [-6, 6], h: 18 }, // plinth and stem
      { x: [-6.6, 6.6], z: [-4.2, 4.2], h: 65 }, // the U and the prongs
    ],
    clear: { x: [-8.5, 8.5], z: [-6.5, 6.5] },
  },
  Ge: {
    name: "Synth Works",
    ...files("ge"),
    boxes: [
      { x: [-6.5, 6.5], z: [-6, 5], h: 0.3 },
      { x: [-6, 6], z: [-4, 4.6], h: 10.7 },
    ],
    clear: { x: [-7, 7], z: [-6.5, 5.5] },
  },
  Gf: {
    name: "Stage One",
    ...files("gf"),
    boxes: [
      { x: [-18, 18], z: [-12, 10], h: 0.3 }, // the deck
      { x: [-13.8, 13.8], z: [0, 9.2], h: 15.5 }, // the stage, shell and stacks
    ],
    clear: { x: [-18.5, 18.5], z: [-12.5, 10.5] },
  },
  Gg: {
    name: "Listening bar",
    ...files("gg"),
    boxes: [
      { x: [-8, 8], z: [-6, 5.5], h: 0.3 },
      { x: [-7.5, 7.5], z: [-4.2, 5], h: 9.6 },
    ],
    clear: { x: [-8.5, 8.5], z: [-6.5, 6] },
  },
  Gh: {
    name: "Sing box",
    ...files("gh"),
    boxes: [
      { x: [-7.5, 7.5], z: [-6, 5.5], h: 0.3 },
      { x: [-7, 7], z: [-4.9, 4.8], h: 13.4 },
    ],
    clear: { x: [-8, 8], z: [-6.5, 6] },
  },
  // Assembly District (district 4): the robotics quarter round the Lattice Spire. Its machines
  // move live (assembly/life.ts), so the boxes include where the rigs reach.
  Aa: {
    name: "Lattice Spire",
    ...files("aa"),
    boxes: [
      { x: [-18.3, 18.3], z: [-18.4, 16], h: 1.6 }, // the base and its floodlights
      { x: [-13.9, 13.9], z: [-13.9, 13.9], h: 9 }, // the legs and arches
      { x: [-11.5, 11.5], z: [-11.5, 11.5], h: 18 },
      { x: [-10.1, 10.1], z: [-10.1, 10.1], h: 33 }, // platform 1
      { x: [-6.6, 6.6], z: [-6.6, 6.6], h: 61 }, // platform 2
      { x: [-3.6, 3.6], z: [-3.6, 3.6], h: 99 }, // the shaft and cabin
      { x: [-1, 1], z: [-1, 1], h: 110 }, // the crane mast; its jib turns 14.5 m round it
    ],
    clear: { x: [-18.6, 18.6], z: [-18.7, 16.3] },
  },
  Ab: {
    name: "Arm Works",
    ...files("ab"),
    boxes: [
      { x: [-15.6, 15.3], z: [-11.5, -9.6], h: 0.3 }, // the apron
      { x: [-15.6, 15.3], z: [-9.6, 9.3], h: 14.6 }, // the hall
      { x: [-13.2, 13.2], z: [-2.3, 2.3], h: 17.4 }, // the roof monitor
    ],
    clear: { x: [-15.9, 15.6], z: [-11.8, 9.6] },
  },
  Ac: {
    name: "Training Gym",
    ...files("ac"),
    boxes: [
      { x: [-16, 16], z: [-10.5, 10], h: 0.3 }, // the deck
      { x: [-15.1, 15.1], z: [-9.5, 6], h: 1.2 }, // the arena and its barrier
      { x: [-13, 13], z: [5.9, 7], h: 9.3 }, // the reward screen
      { x: [-16, -9.2], z: [5.7, 10], h: 4.7 }, // the booth
    ],
    clear: { x: [-16.3, 16.3], z: [-10.8, 10.3] },
  },
  Ad: {
    name: "Charge Stack",
    ...files("ad"),
    boxes: [
      { x: [-8.9, 8.9], z: [-6.2, 2.8], h: 0.4 },
      { x: [-8.4, 7.8], z: [-2.5, 2.4], h: 30 }, // the rack and its lift rails
      { x: [6.4, 8.4], z: [-4, -2.1], h: 27 }, // the lift car's shaft
    ],
    clear: { x: [-9.2, 9.2], z: [-6.5, 3.1] },
  },
  Ae: {
    name: "Frame Gallery",
    ...files("ae"),
    boxes: [{ x: [-11.4, 11.4], z: [-8.5, 7.2], h: 12 }],
    clear: { x: [-11.7, 11.7], z: [-8.8, 7.5] },
  },
  Af: {
    name: "Parts Bazaar",
    ...files("af"),
    boxes: [
      { x: [-13, 13], z: [-6.5, 6], h: 0.3 },
      { x: [-12.5, 12.5], z: [-4.7, 5.6], h: 4 }, // the stalls under their awnings
      { x: [-12.5, 12.5], z: [2.9, 5.6], h: 9.9 }, // the back wall and banner
    ],
    clear: { x: [-13.3, 13.3], z: [-6.8, 6.3] },
  },
  Ag: {
    name: "Exo Fitting Bay",
    ...files("ag"),
    boxes: [{ x: [-9.3, 9.3], z: [-8, 7.3], h: 12 }],
    clear: { x: [-9.6, 9.6], z: [-8.3, 7.6] },
  },
  Ah: {
    name: "Drone Clinic",
    ...files("ah"),
    boxes: [
      { x: [-12, 12], z: [-8.5, -3.3], h: 0.8 }, // the launch pad's deck
      { x: [-10.8, 11.2], z: [-3.3, 5.3], h: 6 }, // the clinic
      { x: [1, 11], z: [-1.1, 5], h: 9 },
    ],
    clear: { x: [-12.3, 12.3], z: [-8.8, 5.8] },
  },
  // Comms Array (district 9): the contact quarter round the Uplink Gate, one of each
  Ha: {
    name: "Uplink Gate",
    ...files("ha"),
    boxes: [
      { x: [-14.4, 14.4], z: [-9.4, 9.4], h: 7.5 }, // the podium
      { x: [-13, 13], z: [-7, 7], h: 85 }, // the two blades and the lintel
      { x: [-7, 7], z: [-5, 5.4], h: 100 }, // the blade tops
      { x: [-6.4, 6.4], z: [-13.6, -4.8], h: 94 }, // the dish (its lower rim is at 83 m)
    ],
    clear: { x: [-15, 15], z: [-14.6, 10] },
  },
  Hb: {
    name: "Message Exchange",
    ...files("hb"),
    boxes: [
      { x: [-9.6, 9.6], z: [-8.7, 7.4], h: 6.4 }, // the post hall
      { x: [-9.6, 9.6], z: [-6.4, 7.4], h: 35.6 },
      { x: [-5.5, 5.5], z: [-4.5, 6.5], h: 41 }, // the sorting dome
    ],
    clear: { x: [-10, 10], z: [-9.2, 8] },
  },
  Hc: {
    name: "Relay 88.1",
    ...files("hc"),
    boxes: [
      { x: [-9.1, 9.1], z: [-6.1, 6.1], h: 7 },
      { x: [-6, 8], z: [-3.6, 5.6], h: 13.6 },
      { x: [-6, -4], z: [2, 4], h: 52 }, // the mast (x mirrored from Blender)
    ],
    clear: { x: [-9.5, 9.5], z: [-7, 6.5] },
  },
  Hd: {
    name: "Array 7",
    ...files("hd"),
    boxes: [
      { x: [-7.6, 7.6], z: [-6.2, 6], h: 6 },
      { x: [-7.6, 7.6], z: [-3, 6], h: 52 }, // the wedge (its face slopes back as it rises)
    ],
    clear: { x: [-8, 8], z: [-6.6, 6.5] },
  },
  He: {
    name: "Skypost",
    ...files("he"),
    boxes: [
      { x: [-4, 11], z: [-5.4, 6.4], h: 8 }, // the hangar
      { x: [-12, -3.8], z: [-4.6, 5.1], h: 8.5 }, // the landing deck and stair
    ],
    clear: { x: [-12.5, 11.5], z: [-8, 6.8] },
  },
  Hf: {
    name: "Holo Call",
    ...files("hf"),
    boxes: [
      { x: [-8.5, 8.5], z: [-5.6, 5.4], h: 0.3 },
      { x: [-8.2, 8.2], z: [-4.4, 5], h: 7.7 },
    ],
    clear: { x: [-9, 9], z: [-6, 5.8] },
  },
  Hg: {
    name: "Beacon",
    ...files("hg"),
    boxes: [
      { x: [-5.3, 5.3], z: [-5, 5], h: 4 }, // the pavilion
      { x: [-3, 3], z: [-3, 3], h: 35 },
    ],
    clear: { x: [-6, 6], z: [-6, 6] },
  },
  Hh: {
    name: "Postcard Cafe",
    ...files("hh"),
    boxes: [
      { x: [-7, 7], z: [-7, 5.4], h: 0.25 },
      { x: [-6.6, 6.6], z: [-5.6, 5], h: 7.9 },
    ],
    clear: { x: [-7.5, 7.5], z: [-7.5, 5.8] },
  },
};

function podium(k: string, name: string, half: number): KitType {
  return {
    name,
    ...files(k),
    boxes: [{ x: [-half, half], z: [-4.5, 3.75], h: 14.8 }],
    clear: { x: [-half - 0.8, half + 0.8], z: [-5.5, 4.5] },
  };
}

function office(k: string, name: string, h: number): KitType {
  return {
    name,
    ...files(k),
    boxes: [
      { x: [-8.5, 8.5], z: [-9.5, 7], h: 6 }, // podium and canopy
      { x: [-8, 8], z: [-7, 7], h }, // tower
    ],
    clear: { x: [-9.5, 9.5], z: [-11.5, 8] },
  };
}

function walkUp(k: string, name: string, h: number): KitType {
  return {
    name,
    ...files(k),
    boxes: [
      { x: [-5, 5], z: [-4.5, 4.5], h }, // the block
      { x: [-6.45, -5], z: [-4, 4], h: h - 1 }, // the outside stair
    ],
    clear: { x: [-7, 5.5], z: [-6.6, 5] },
  };
}

function terrace(k: string, name: string, h: number): KitType {
  return {
    name,
    ...files(k),
    boxes: [
      { x: [-6.5, 6.5], z: [-6, 6], h }, // slabs and core
      { x: [-5.7, -1.5], z: [1, 5.2], h: h + 3 }, // roof plant room and solar
    ],
    clear: { x: [-7.5, 7.5], z: [-8, 6.5] },
  };
}

/** The sakura shop's two crowns in its model frame (x along the street, y up, z across,
 *  street front at -z): petals fall from these and the butterfly circles the shop. */
export const SAKURA_CROWNS = [
  { c: [2.9, 6.2, -4.6], r: [4.4, 3.4, 5.8] }, // the big tree, arching over the roof
  { c: [-4.4, 4.8, 2.8], r: [4.8, 2.5, 5.0] }, // the one behind
] as const;

/** Districts whose buildings are all hand-placed kit pieces: the seeded filler skips them. */
export const KIT_CRAFTED: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** Where kit buildings stand: district index, distance along the ring from its centre,
 *  and the model origin's distance across (the street front is 8.5 / 6.5 m nearer). */
export type KitPlacement = { key: KitKey; district: number; ds: number; z: number; flip?: boolean };

export const KIT_PLACED: KitPlacement[] = [
  // Docking Hub. The tall A stood at ds -42 beside the twins and drew the eye from them;
  // it is out until it has a new place (idea #33).
  { key: "C", district: 0, ds: 52, z: 21 },
  { key: "H", district: 0, ds: 0, z: 0 },
  // west of the twins: low walk-ups on the street, mid towers behind, stepping up away
  { key: "Da", district: 0, ds: -45.7, z: 18.5 },
  { key: "Db", district: 0, ds: -86, z: 18.5 },
  { key: "Ea", district: 0, ds: -66.8, z: 20 },
  { key: "Ea", district: 0, ds: -46.5, z: 45 },
  { key: "Eb", district: 0, ds: -82, z: 47 },
  // east of the twins: walk-up past Kit C, fin tower and walk-up behind, kept low
  { key: "Db", district: 0, ds: 86, z: 18.5 },
  { key: "Ea", district: 0, ds: 58, z: 50 },
  { key: "Da", district: 0, ds: 85, z: 49 },
  // window side: the night market west of the forecourt, the kiosk row east
  { key: "M", district: 0, ds: -50, z: -21, flip: true },
  { key: "Ka", district: 0, ds: 48, z: -16.5, flip: true },
  { key: "Kb", district: 0, ds: 58, z: -16.5, flip: true },
  { key: "Ka", district: 0, ds: 70, z: -16.5, flip: true },
  { key: "Kb", district: 0, ds: 80, z: -16.5, flip: true },
  // Origin Quarters: the sakura shop alone in its clearing on the window side
  { key: "S", district: 1, ds: 64, z: -35, flip: true },
  // Origin Quarters, wall side west: walk-ups with lanes between (front row on the street, a
  // second row behind), three terrace blocks at the back
  { key: "Wa", district: 1, ds: -87, z: 17 },
  { key: "Wc", district: 1, ds: -70.9, z: 17 },
  { key: "Wb", district: 1, ds: -54.8, z: 17 },
  { key: "Wb", district: 1, ds: -84, z: 31 },
  { key: "Wd", district: 1, ds: -67.5, z: 31 },
  { key: "Wa", district: 1, ds: -51, z: 31 },
  { key: "Na", district: 1, ds: -86.8, z: 49 },
  { key: "Nb", district: 1, ds: -68.3, z: 49 },
  { key: "Na", district: 1, ds: -50, z: 49 },
  // the pocket garden
  { key: "G", district: 1, ds: -28, z: 31.5 },
  // east of the station lane
  { key: "Wd", district: 1, ds: 47, z: 17 },
  { key: "Wa", district: 1, ds: 63, z: 17 },
  { key: "Wc", district: 1, ds: 79, z: 17 },
  { key: "Wc", district: 1, ds: 55, z: 31 },
  { key: "Wb", district: 1, ds: 71, z: 31 },
  { key: "Wd", district: 1, ds: 87, z: 31 },
  { key: "Nb", district: 1, ds: 57, z: 49 },
  { key: "Na", district: 1, ds: 75.3, z: 49 },
  // homes on the window side
  { key: "Ra", district: 1, ds: -88, z: -17.5, flip: true },
  { key: "Rb", district: 1, ds: -73.9, z: -17.5, flip: true },
  { key: "Ra", district: 1, ds: -61.6, z: -17.5, flip: true },
  { key: "Rb", district: 1, ds: -47.5, z: -17.5, flip: true },
  { key: "Ra", district: 1, ds: -35.2, z: -17.5, flip: true },
  { key: "Rb", district: 1, ds: -21.1, z: -17.5, flip: true },
  // ---- Signal Core: one tall tower (the leaf crown) with its low screen podium in front, the
  // lab office east with the second podium low beside it, the two research pavilions on the
  // window side. One of each, no repeats; the empty lots are left open on purpose.
  { key: "Tc", district: 2, ds: -55, z: 40 },
  { key: "Pa", district: 2, ds: -55, z: 15 },
  { key: "Ob", district: 2, ds: 62, z: 30 },
  { key: "Pb", district: 2, ds: 85, z: 15 },
  { key: "La", district: 2, ds: 40, z: -19, flip: true },
  { key: "Lb", district: 2, ds: 72, z: -21, flip: true },
  // ---- Foundry Bays: the builder's tower west of the four project bays (its platform reaches
  // out over the lofts' side), workshops behind the bays, machine hall and crane yard east;
  // window side: maker lofts west, the test yard, the clinic and the parts shop east.
  { key: "Fa", district: 3, ds: -68, z: 32 },
  { key: "Ua", district: 3, ds: -14, z: 37.5 },
  { key: "Ub", district: 3, ds: 13.2, z: 41 },
  { key: "Xa", district: 3, ds: 55, z: 23 },
  { key: "Xb", district: 3, ds: 79, z: 47 },
  { key: "Ia", district: 3, ds: -86, z: -19, flip: true },
  { key: "Ib", district: 3, ds: -66, z: -19, flip: true },
  { key: "Va", district: 3, ds: -28, z: -26, flip: true },
  { key: "Qa", district: 3, ds: 37, z: -16, flip: true },
  { key: "Qb", district: 3, ds: 60, z: -18.5, flip: true },
  // ---- Archive Vault: the one tall tower (the Stacks) west with the low Hall of Records in
  // front of it, the stone court behind the vault left open; the trophy gallery and the medal
  // wheel east (the wheel set back so it shows beside the gallery); window side: the reflecting
  // pavilion on the pool, the records shop and the observatory. One of each, no repeats.
  { key: "Ya", district: 5, ds: -62, z: 44 },
  { key: "Yb", district: 5, ds: -62, z: 20 },
  { key: "Za", district: 5, ds: 58, z: 24 },
  { key: "Zb", district: 5, ds: 83.5, z: 42 },
  { key: "Ba", district: 5, ds: -40, z: -32, flip: true },
  { key: "Bb", district: 5, ds: 45, z: -18, flip: true },
  { key: "Bc", district: 5, ds: 78, z: -20, flip: true },
  // ---- Academy Terraces: the library drum and the lecture hall west of the landmark's terraces,
  // the knowledge tower east (the one tall) with the low greenhouse lab in front of it; the park
  // along the window: study pods west, the amphitheatre facing Earth in the middle, the cafe east.
  { key: "Jb", district: 6, ds: -81, z: 26 },
  { key: "Ja", district: 6, ds: -50, z: 23 },
  { key: "Jc", district: 6, ds: 68, z: 42 },
  { key: "Jd", district: 6, ds: 68, z: 18 },
  { key: "Je", district: 6, ds: -70, z: -28, flip: true },
  { key: "Jg", district: 6, ds: 0, z: -27, flip: true },
  { key: "Jf", district: 6, ds: 60, z: -24, flip: true },
  // Broadcast Spire: the LED-skin tower west of the portal tower with low blocks round it, the
  // voxel block east past the station; screen stack, club and rain tower on the window side, the
  // bento corner and noodle bar across the street from the portal (2026-12-31: moved from beside
  // it, then 6 m east, off the rain tower), the gas and market block east of them
  { key: "Ca", district: 7, ds: -76, z: 42 },
  { key: "Cg", district: 7, ds: -76, z: 18 },
  { key: "Cc", district: 7, ds: -46, z: 22 },
  { key: "Ch", district: 7, ds: -1.9, z: -23, flip: true }, // 7 m clear of the rain tower
  { key: "Cj", district: 7, ds: 16.3, z: -22.5, flip: true }, // fronts on the window side's line, z ~ -18
  { key: "Cd", district: 7, ds: 64, z: 34 },
  { key: "Cb", district: 7, ds: -78, z: -22, flip: true },
  { key: "Ci", district: 7, ds: -52, z: -21, flip: true },
  { key: "Ce", district: 7, ds: -22, z: -24, flip: true },
  { key: "Cf", district: 7, ds: 60, z: -22, flip: true },
  // Resonance Core. The Lantern stands back from the plaza with low buildings round it; the
  // Fork towers balance it across the station lane (ds 28.5..39.5, kept clear). Everything stays
  // under z 48 at the top so the Loop line (z 52.2, ~104 m up) passes clear.
  { key: "Ga", district: 8, ds: -62, z: 32 },
  { key: "Gc", district: 8, ds: -30, z: 22 },
  { key: "Gb", district: 8, ds: 0, z: 28 }, // steps meet the plaza disc (r 17) 2 m out
  { key: "Gd", district: 8, ds: 62, z: 24 },
  { key: "Ge", district: 8, ds: 84, z: 16 },
  { key: "Gh", district: 8, ds: -62, z: -20, flip: true },
  { key: "Gf", district: 8, ds: 0, z: -31, flip: true },
  { key: "Gg", district: 8, ds: 50, z: -19, flip: true },
  // Comms Array. The Uplink Gate faces the landmark's three dishes across the boulevard, its
  // dish aimed the same way, at Earth; the window side keeps the dishes' ground (ds +-26) open.
  { key: "Hc", district: 9, ds: -76, z: 20 },
  { key: "Hb", district: 9, ds: -42, z: 22 },
  { key: "Ha", district: 9, ds: 0, z: 32 },
  { key: "Hd", district: 9, ds: 62, z: 24 },
  { key: "Hh", district: 9, ds: 86, z: 17 },
  { key: "He", district: 9, ds: -76, z: -22, flip: true },
  { key: "Hf", district: 9, ds: -46, z: -19, flip: true },
  { key: "Hg", district: 9, ds: 46, z: -24, flip: true },
  // Assembly District. Wall side: the Drone Clinic and the Arm Works on the street with the
  // Charge Stack rising behind them, the Lattice Spire east of the station (its crane jib
  // stops at z 44.5, short of the Loop line). Window side: Frame Gallery and Training Gym
  // west of the landmark, Parts Bazaar and Exo Fitting Bay east of it.
  { key: "Ah", district: 4, ds: -80, z: 18 },
  { key: "Ab", district: 4, ds: -46, z: 22 },
  { key: "Ad", district: 4, ds: -76, z: 34 },
  { key: "Aa", district: 4, ds: 68, z: 30 },
  { key: "Ae", district: 4, ds: -80.5, z: -19, flip: true },
  { key: "Ac", district: 4, ds: -49.5, z: -21, flip: true },
  { key: "Af", district: 4, ds: 38, z: -16, flip: true },
  { key: "Ag", district: 4, ds: 67, z: -18, flip: true },
];

/** Parts that turn: GLB nodes named `*_spin` rotate about their local z (the ring's axis). */
export const KIT_SPIN = { radPerS: 0.06 };

/** How the baked atlases are mixed on screen (tune here). */
export const KIT_LOOK = {
  /** undoes the bake's LIT_SCALE (0.5) */
  litGain: 2,
  /** scales decoded glow; neon is baked at 7-22, windows at ~1 (bloom threshold is 0.8) */
  glowGain: 0.32,
  /** decoded glow is capped here before the gain, so one hot pixel can't blow out */
  glowCap: 14,
  /** sky fill on the albedo, like the scene's hemisphere light (World.tsx) */
  fill: 0.2,
  /** neon signs (additive) relative to the body's glow */
  signGain: 1.1,
};

type Footprint = { s: number; z: number; ls: number; lz: number; h: number };

/** A local box placed on the ring: unrolled (s, z) centre and size. */
function place(p: KitPlacement, centerS: number, x: [number, number], z: [number, number], h: number): Footprint {
  const f = p.flip ? -1 : 1;
  const xa = x[0] * f, xb = x[1] * f;
  const za = z[0] * f, zb = z[1] * f;
  return {
    s: centerS + p.ds + (xa + xb) / 2,
    z: p.z + (za + zb) / 2,
    ls: Math.abs(xb - xa),
    lz: Math.abs(zb - za),
    h,
  };
}

/** Colliders and keep-clear areas of every placed kit building. */
export function kitFootprints(districtCenter: (i: number) => number) {
  const boxes: Footprint[] = [];
  const clears: Footprint[] = [];
  for (const p of KIT_PLACED) {
    const t = KIT_TYPES[p.key];
    const c = districtCenter(p.district);
    for (const b of t.boxes) boxes.push(place(p, c, b.x, b.z, b.h));
    clears.push(place(p, c, t.clear.x, t.clear.z, 0));
  }
  return { boxes, clears };
}
