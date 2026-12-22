import { colors } from "@/styles/tokens";
import { box, cyl, dish, sphere, torus, type Landmark, type Part, type Spinner } from "./parts";

// Block-out landmarks, one per district, in ring order (src/content/districts.ts).
// Local frame: ds along the ring from the district centre, z across (+z = tall side,
// the street face of the front row is at z = 11; -z = window side), h up.
// The boulevard (|z| < 9) stays clear at ground level. Each one is the district's
// signature from the concept PDF, section 05, in simple shapes: Blender models replace
// these lists in phases 6-7. Tune any number here; nothing else depends on them.

const TAU = Math.PI * 2;
const range = (n: number, f: (i: number) => Part | Part[]) => Array.from({ length: n }, (_, i) => f(i)).flat();

/** Dish facing `tilt` radians above the -z horizon (toward space), with rim light, feed and optional beam. */
function aimedDish(ds: number, z: number, h: number, r: number, depth: number, tilt: number, beam = 0): Part[] {
  const rotX = -(Math.PI / 2 - tilt); // +Y (dish axis) -> up and toward -z
  const dir = [0, -Math.cos(tilt), Math.sin(tilt)] as const; // (s, z, h)
  const along = (d: number): [number, number, number] => [ds + dir[0] * d, z + dir[1] * d, h + dir[2] * d];
  const focus = (r * r) / (4 * depth);
  const parts: Part[] = [
    cyl([ds, z, 0], 1, h - 1.5, "dark"),
    box([ds, z, h - 2], 3.2, 1.2, 2.2, "dark"),
    dish([ds, z, h], r, depth, "ceramic", { rot: [rotX, 0, 0] }),
    torus(along(depth), r, 0.09, "glow", { rot: [rotX, 0, 0] }),
    cyl(along(0), 0.22, focus, "dark", { rot: [rotX, 0, 0], seg: 8 }),
    sphere(along(focus), 0.55, "glow", { power: 1.3 }),
  ];
  if (beam) parts.push(cyl(along(focus), 0.35, beam, "holo", { rot: [rotX, 0, 0], open: true, power: 2.2, seg: 16 }));
  return parts;
}

/** Light rings up a tapered column. */
const columnRings = (ds: number, z: number, r0: number, r1: number, height: number, at: number[], tube = 0.12): Part[] =>
  at.map((h) => torus([ds, z, h], r0 + (r1 - r0) * (h / height) + tube, tube, "glow"));

// ---------------------------------------------------------------- 0 Docking Hub: hero

const dockingHub: Landmark = {
  accent: colors.ionCyan,
  parts: [
    // hologram stage: the hero name hologram stands here (hero/HeroHologram.tsx)
    cyl([0, 20, 0], 10, 0.7, "ceramic", { seg: 64 }),
    cyl([0, 20, 0], 7.5, 1.4, "dark", { seg: 64 }),
    torus([0, 20, 0.7], 10.02, 0.07, "glow"),
    torus([0, 20, 1.4], 7.55, 0.06, "glow"),
    cyl([0, 20, 1.4], 2.2, 0.2, "glow", { power: 0.8 }),
    ...range(6, (i) => box([Math.cos((i / 6) * TAU) * 8.8, 20 + Math.sin((i / 6) * TAU) * 8.8, 0.7], 0.6, 0.6, 1.1, "dark", { solid: false })),
    // docking lift: the column ships ride up to the axis
    cyl([0, 46, 0], 7, 6, "dark"),
    cyl([0, 46, 0], 4, 170, "dark", { rTop: 2.6, seg: 24 }),
    ...columnRings(0, 46, 4, 2.6, 170, [20, 50, 80, 110, 140]),
    sphere([0, 46, 171.5], 1.6, "glow", { power: 1.5 }),
  ],
  // behind the stage for the lift; across the street so the hero camera has room
  // (and the window onto space opens up behind the visitor)
  clear: [
    { ds: [-14, 14], z: [22, 58] },
    { ds: [-22, 22], z: [-44, -22] },
  ],
};

// ---------------------------------------------------------------- 1 Origin Quarters: about

const originQuarters: Landmark = {
  accent: colors.sodiumAmber,
  parts: [
    // a calm home pavilion with a warm lit front
    box([0, 16, 0], 24, 9, 6, "ceramic"),
    box([0, 15.5, 6], 28, 12, 0.5, "dark"),
    box([0, 9.56, 6.1], 28, 0.08, 0.1, "glow"),
    box([0, 11.45, 1.1], 20, 0.1, 3.8, "glow", { power: 0.38 }),
    ...range(6, (i) => box([-10 + i * 4, 11.38, 1.1], 0.3, 0.22, 3.8, "dark", { solid: false })),
    box([-18, 14, 0], 6, 3, 0.8, "plant"),
    box([18, 14, 0], 6, 3, 0.8, "plant"),
    // story stage: the hologram host tells the story here
    cyl([0, -16, 0], 6, 0.4, "ceramic", { seg: 64 }),
    torus([0, -16, 0.4], 6.03, 0.06, "glow"),
    cyl([0, -16, 0.4], 5, 9, "holo", { open: true, power: 0.45, seg: 48 }),
  ],
};

// ---------------------------------------------------------------- 2 Signal Core: research

const signalCore: Landmark = {
  accent: colors.ionCyan,
  parts: [
    // the sky junction: a control tower with three pod-lane rings
    cyl([0, 32, 0], 5, 78, "glass", { rTop: 3.5, seg: 24 }),
    sphere([0, 32, 79], 1.4, "glow", { power: 1.4 }),
    ...[28, 44, 60].flatMap((h) => [
      torus([0, 32, h], 13, 0.7, "ceramic"),
      torus([0, 32, h], 13.75, 0.09, "glow"),
      box([0, 23, h - 0.2], 0.5, 8, 0.4, "dark"),
      box([0, 41, h - 0.2], 0.5, 8, 0.4, "dark"),
      box([-9, 32, h - 0.2], 8, 0.5, 0.4, "dark"),
      box([9, 32, h - 0.2], 8, 0.5, 0.4, "dark"),
    ]),
    // papers as glass monoliths you can open
    ...range(5, (i) => {
      const ds = -14 + i * 7;
      return [
        box([ds, -16, 0], 3, 1.2, 0.25, "dark"),
        box([ds, -16, 0.25], 2.4, 0.5, 6.5, "glass", { solid: true }),
        box([ds, -16, 6.75], 2.4, 0.52, 0.08, "glow"),
      ];
    }),
  ],
  spinners: [
    {
      // pods circling the junction
      at: [0, 32, 0],
      speed: 0.18,
      parts: [36, 52].flatMap((h, k) =>
        range(3, (i) => torus([0, 0, h], 16 + k * 2, 0.14, "glow", { arc: 0.5, rot: [0, (i / 3) * TAU + k, 0] })),
      ),
    },
  ],
  clear: [{ ds: [-17, 17], z: [20, 50] }],
};

// ---------------------------------------------------------------- 3 Foundry Bays: projects

const bay = (x: number): Part[] => [
  box([x, 16, 9], 11, 10, 0.8, "dark"),
  box([x - 5.2, 16, 0], 0.6, 10, 9, "ceramic"),
  box([x + 5.2, 16, 0], 0.6, 10, 9, "ceramic"),
  box([x, 20.7, 0], 11, 0.6, 9, "dark"),
  // the door frame that lights when the bay powers on
  box([x, 11.1, 8.55], 10.4, 0.12, 0.15, "glow"),
  box([x - 5.05, 11.1, 0], 0.15, 0.12, 8.6, "glow"),
  box([x + 5.05, 11.1, 0], 0.15, 0.12, 8.6, "glow"),
  // the machine
  cyl([x, 16.5, 0], 2.2, 0.6, "ceramic"),
  torus([x, 16.5, 0.6], 2.25, 0.06, "glow", { power: 0.6 }),
  box([x, 16.5, 0.6], 3, 3, 3.5, "dark", { rot: [0, Math.PI / 4, 0], solid: true }),
];

const foundryBays: Landmark = {
  accent: "#F4EFE6",
  parts: [...[-18, -6, 6, 18].flatMap(bay), box([0, 22, 9.8], 48, 3, 1.2, "ceramic")],
};

// ---------------------------------------------------------------- 4 Assembly District: robotics

const assemblyDistrict: Landmark = {
  accent: colors.sodiumAmber,
  parts: [
    // the night-shift hall with a sawtooth roof
    box([0, 21, 0], 40, 1, 14, "dark"),
    box([-20, 16, 0], 1, 10, 14, "dark"),
    box([20, 16, 0], 1, 10, 14, "dark"),
    ...range(6, (i) => box([-20 + i * 8, 11.6, 0], 0.8, 0.8, 14, "dark")),
    ...range(5, (i) => {
      const x = -16 + i * 8;
      return [
        box([x, 16, 14], 8.4, 10.6, 0.5, "dark", { rot: [0, 0, 0.32] }),
        box([x + 3.7, 16, 13.2], 0.15, 10, 2.6, "glow", { power: 0.8 }),
      ];
    }),
    // gantry crane over the boulevard, a chassis hanging from it
    ...[-12, 12].flatMap((x) => [box([x, -10, 0], 1, 1, 17, "dark"), box([x, 10, 0], 1, 1, 17, "dark")]),
    box([0, -10, 17], 26, 1, 1.2, "dark"),
    box([0, 10, 17], 26, 1, 1.2, "dark"),
    box([2, 0, 17.1], 1.4, 21, 1.2, "ceramic"),
    cyl([2, 0, 11], 0.05, 6.1, "dark", { seg: 6 }),
    box([2, 0, 8.6], 3, 2, 2.4, "ceramic", { rot: [0, 0.4, 0] }),
    ...[-6, 6].flatMap((x) => [
      box([x, -10, 16.7], 1.8, 0.7, 0.25, "glow", { power: 1.2 }),
      box([x, 10, 16.7], 1.8, 0.7, 0.25, "glow", { power: 1.2 }),
    ]),
    // conveyor carrying the robots in date order
    box([0, -15, 0], 44, 2.4, 1, "dark"),
    box([0, -13.76, 1], 44, 0.08, 0.06, "glow"),
    box([0, -16.24, 1], 44, 0.08, 0.06, "glow"),
    ...range(5, (i) => box([-16 + i * 8, -15, 1], 1.5, 1.5, 1.3, "ceramic", { solid: false })),
  ],
};

// ---------------------------------------------------------------- 5 Archive Vault: achievements

const archiveVault: Landmark = {
  accent: colors.hazeLilac,
  parts: [
    box([0, 18, 0], 30, 12, 22, "ceramic"),
    box([0, 11.95, 18], 24, 0.1, 0.4, "glow"),
    // the round vault door
    cyl([0, 11.4, 7.5], 6.5, 1.2, "dark", { axis: "z", seg: 64 }),
    torus([0, 10.8, 7.5], 6.6, 0.15, "glow", { axis: "z" }),
    torus([0, 10.75, 7.5], 4.2, 0.1, "glow", { axis: "z", power: 0.7 }),
    torus([0, 10.6, 7.5], 1.6, 0.18, "ceramic", { axis: "z" }),
    ...range(4, (i) => box([0, 10.65, 7.5 - 0.1], 3.4, 0.2, 0.2, "ceramic", { rot: [0, 0, (i / 4) * Math.PI], solid: false })),
    // trophies floating in stasis cases
    ...range(6, (i) => {
      const ds = -15 + i * 6;
      return [
        cyl([ds, -15, 0], 1.25, 0.8, "dark"),
        cyl([ds, -15, 0.8], 1, 3, "glass", { solid: false }),
        torus([ds, -15, 0.82], 1.05, 0.05, "glow"),
        torus([ds, -15, 3.8], 1.05, 0.05, "glow"),
        sphere([ds, -15, 2.3], 0.42, "glow", { power: 0.7 }),
      ];
    }),
  ],
};

// ---------------------------------------------------------------- 6 Academy Terraces: education

const terrace = (k: number): Part[] => {
  const w = 44 - k * 4;
  const h = 3 + k * 3.5;
  const z0 = 11 + k * 8; // front edge
  const side = k % 2 ? 1 : -1;
  const parts: Part[] = [
    box([0, z0 + 4, 0], w, 8, h, "ceramic"),
    box([0, z0 + 0.7, h], w - 2, 1.2, 0.6, "plant"),
    box([0, z0 - 0.04, h - 0.12], w, 0.08, 0.1, "glow"),
    ...range(3, (i) => {
      const x = (-0.3 + i * 0.3) * w + (k % 2 ? 3 : -3);
      return [cyl([x, z0 + 4.5, h], 0.2, 1.6, "dark", { seg: 6 }), sphere([x, z0 + 4.5, h + 2.4], 1.3, "plant")];
    }),
  ];
  if (k < 4) {
    // a light bridge climbing from this level's front edge to the next one's
    const rise = 3.5;
    parts.push(
      box([side * (w / 2 - 5), z0 + 4, h + rise / 2 - 0.05], 1.4, 8.75, 0.1, "glow", {
        rot: [-Math.atan2(rise, 8), 0, 0],
        power: 0.7,
      }),
    );
  }
  return parts;
};

const academyTerraces: Landmark = {
  accent: "#9BE3A3",
  parts: range(5, terrace),
  clear: [{ ds: [-24, 24], z: [20, 58] }],
};

// ---------------------------------------------------------------- 7 Broadcast Spire: posts

const SCREENS = 8;
const broadcastSpire: Landmark = {
  accent: colors.pulseMagenta,
  parts: [
    cyl([0, 30, 0], 10, 1, "ceramic", { seg: 8 }),
    cyl([0, 30, 1], 7, 140, "dark", { rTop: 0.5, seg: 8 }),
    ...columnRings(0, 30, 7, 0.5, 140, [20, 45, 70, 95, 120], 0.14),
    cyl([0, 30, 141], 0.3, 30, "dark", { seg: 6 }),
    sphere([0, 30, 171], 1.2, "glow", { power: 1.6 }),
    // where you stand: the screens orbit around this disc
    cyl([0, -16, 0], 3, 0.25, "ceramic", { seg: 48 }),
    torus([0, -16, 0.25], 3.03, 0.06, "glow"),
  ],
  spinners: [
    {
      at: [0, -16, 0],
      speed: 0.12,
      parts: range(SCREENS, (i) => {
        const a = (i / SCREENS) * TAU;
        const x = Math.cos(a) * 8;
        const z = Math.sin(a) * 8;
        const face = Math.atan2(x, z);
        return [
          box([x, z, 2.6], 4.4, 0.2, 2.7, "dark", { rot: [0, face, 0] }),
          box([x * 0.985, z * 0.985, 2.8], 4, 0.06, 2.3, "glow", { rot: [0, face, 0], power: 0.32 }),
        ];
      }),
    },
  ],
  clear: [{ ds: [-14, 14], z: [18, 44] }],
};

// ---------------------------------------------------------------- 8 Resonance Core: music + multiplayer

const PAD_R = 9;
const resonanceCore: Landmark = {
  accent: colors.signalOrange,
  parts: [
    // the gathering plaza on the boulevard
    cyl([0, 0, 0], 17, 0.06, "dark", { seg: 96 }),
    torus([0, 0, 0.06], 17, 0.08, "glow"),
    torus([0, 0, 0.06], 12, 0.05, "glow", { power: 0.6 }),
    // four harmony pads, each sending a beam up to the core
    ...range(4, (i) => {
      const a = Math.PI / 4 + (i / 4) * TAU;
      const at = [Math.cos(a) * PAD_R, Math.sin(a) * PAD_R] as const;
      return [
        cyl([at[0], at[1], 0], 2.4, 0.18, "ceramic"),
        torus([at[0], at[1], 0.18], 2.45, 0.09, "glow"),
        cyl([at[0], at[1], 0.18], 1.6, 0.03, "glow", { power: 0.5 }),
        cyl([at[0], at[1], 0.2], 0.5, 13, "holo", { open: true, power: 1.4, seg: 16 }),
      ];
    }),
    // the core floating above
    torus([0, 0, 15], 10, 0.7, "ceramic"),
    torus([0, 0, 15], 9.2, 0.12, "glow"),
    sphere([0, 0, 15], 2.4, "glow", { power: 0.9 }),
  ],
  spinners: [
    {
      at: [0, 0, 15],
      speed: 0.45,
      parts: [
        torus([0, 0, 0], 4, 0.12, "glow", { axis: "x" }),
        torus([0, 0, 0], 4.7, 0.18, "ceramic", { axis: "z" }),
      ],
    },
  ],
};

// ---------------------------------------------------------------- 9 Comms Array: contact

const commsArray: Landmark = {
  accent: colors.ionCyan,
  parts: [
    ...aimedDish(-17, -33, 11, 6, 1.8, 0.45),
    ...aimedDish(0, -34, 14, 8.5, 2.6, 0.55, 420),
    ...aimedDish(17, -33, 11, 6, 1.8, 0.45),
    // the terminal where you write your message
    cyl([0, -14, 0], 3, 0.3, "ceramic", { seg: 48 }),
    torus([0, -14, 0.3], 3.03, 0.06, "glow"),
    box([0, -14, 0.3], 1.3, 0.6, 1.2, "dark", { solid: false }),
    box([0, -13.68, 0.9], 1.1, 0.04, 0.5, "glow", { power: 0.5 }),
  ],
  clear: [{ ds: [-26, 26], z: [-46, -22] }],
};

export const LANDMARKS: Landmark[] = [
  dockingHub,
  originQuarters,
  signalCore,
  foundryBays,
  assemblyDistrict,
  archiveVault,
  academyTerraces,
  broadcastSpire,
  resonanceCore,
  commsArray,
];

export type { Spinner };
