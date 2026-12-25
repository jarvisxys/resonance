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

export type KitKey = "A" | "C" | "H";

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
};

/** Where kit buildings stand: district index, distance along the ring from its centre,
 *  and the model origin's distance across (the street front is 8.5 / 6.5 m nearer). */
export type KitPlacement = { key: KitKey; district: number; ds: number; z: number; flip?: boolean };

export const KIT_PLACED: KitPlacement[] = [
  // Docking Hub. The tall A stood at ds -42 beside the twins and drew the eye from them;
  // it is out until it has a new place (idea #33).
  { key: "C", district: 0, ds: 52, z: 21 },
  { key: "H", district: 0, ds: 0, z: 0 },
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
