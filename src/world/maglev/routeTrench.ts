import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { CIRCUMFERENCE, WINDOW_EDGE } from "../ring/geometry";
import { LANDMARKS } from "../districts/landmarks";
import { box, cyl, partFrame, partGeometry, sphere, torus, type Part } from "../districts/parts";
import { LINE, STATION, STATIONS, TRAIN_DOORS } from "./line";
import { C, F, SCREEN, TRENCH, span } from "./kit";
import { add, bar, between, strip, sweep, type Groups, type Span } from "./sweep";

// Trench route: the line runs in a channel cut into the floor along the window edge,
// under a walkable glass lid. The window glass carries straight on down as the
// channel's outer wall, so a rider glides along beside open space with the city
// overhead through the lid. Stations are halls under the same glass, reached by a
// glass lift kiosk standing on the street. Nothing rises above the street, so the
// view from the hero to the window stays completely open.
//
// Numbers are in kit.ts (TRENCH) and line.ts (LINE); the rest are tunable here.

const W = WINDOW_EDGE;
/** Guideway cross-section (z offset from the track centre); its top is just under the train's skirts. */
const GUIDE = { top: F - 0.62, half: 1.45, base: 0.9, shoulder: 0.5, lip: 0.16 };
/** Ribs in the window glass and across the lid, this far apart. */
const RIB = 6;

/** The station halls' spans (the lid is wider there and the city-side wall steps back). */
const halls = (): Span[] => Array.from({ length: STATIONS }, (_, i) => span(i, -STATION.half - 0.5, STATION.half + 0.5));
const inHall = (s: number) => halls().some(([a, b]) => s > a && s < b);

function channel(groups: Groups) {
  const bot = TRENCH.bottom;
  const Wi = TRENCH.inner;
  const open = between(halls());
  // floor of the channel, the hull underneath it and its outer edge
  add(groups, "dark", sweep([[Wi, bot], [W, bot]]), "#121318");
  add(groups, "dark", sweep([[W, bot - 0.35], [Wi, bot - 0.35]]), C.graphite);
  add(groups, "dark", sweep([[W, bot], [W, bot - 0.35]]), C.graphite);
  for (const z of [W + 0.35, LINE.z + GUIDE.half + 0.55]) add(groups, "glow", strip(z, bot + 0.004, 0.05, 1), C.cyan, 0.55);
  // the window: glass all the way down, with a lit sill
  add(groups, "glass", sweep([[W, 0], [W, bot]]), "#8fb8c8");
  add(groups, "glow", strip(W + 0.02, bot + 0.1, 0.05, 2), C.cyan, 0.8);
  add(groups, "ceramic", bar([0, CIRCUMFERENCE], W - 0.02, W + 0.2, -0.16, -0.002), colors.ceramic);
  // city-side wall: low part everywhere (under the platforms too), full height between the halls
  add(groups, "dark", sweep([[Wi, F - 0.9], [Wi, bot]]), C.panel);
  add(groups, "glow", strip(Wi - 0.006, bot + 0.5, 0.04, -2), C.cyan, 0.5);
  for (const sp of open) {
    add(groups, "dark", sweep([[Wi, 0], [Wi, F - 0.9]], sp), C.panel);
    add(groups, "glow", strip(Wi - 0.006, -1.1, 0.05, -2, sp), C.white, 0.7);
    add(groups, "glow", strip(Wi - 0.006, F - 0.35, 0.05, -2, sp), C.cyan, 0.85);
    // the lid between the halls, its lit kerb at street level
    add(groups, "glass", sweep([[Wi, 0.002], [W, 0.002]], sp), "#8fb8c8");
    add(groups, "glow", strip(Wi + 0.1, 0.006, 0.07, 1, sp), C.cyan, 0.9);
    add(groups, "ceramic", strip(Wi + 0.34, 0.004, 0.3, 1, sp), colors.ceramic);
  }
  // soft lights under the lid, along the window side, so the train's roof catches them
  add(groups, "glow", strip(W + 0.45, -0.12, 0.08, -1), C.white, 0.4);
}

function guideway(groups: Groups) {
  const z = LINE.z;
  const { top, half: wt, base: wb, shoulder, lip } = GUIDE;
  const bot = TRENCH.bottom;
  const flank = top - shoulder;
  add(groups, "dark", sweep([[z - wt, top - lip], [z - wt, flank], [z - wb, bot], [z + wb, bot], [z + wt, flank], [z + wt, top - lip]]), C.graphite);
  add(groups, "dark", sweep([[z + wt, top], [z - wt, top]]), C.panel);
  for (const side of [-1, 1] as const) {
    const e = z + side * wt;
    add(groups, "ceramic", sweep(side > 0 ? [[e, top - lip], [e, top]] : [[e, top], [e, top - lip]]), colors.ceramic);
    add(groups, "glow", strip(z + side * 1.02, top + 0.012, 0.07, 1), C.cyan, 0.85);
    add(groups, "glow", strip(z + side * (wt + 0.006), top - 0.26, 0.05, side > 0 ? 2 : -2), C.white, 0.7);
  }
}

/** The bass-lit strips either side of the guideway (their own mesh, so the material can pulse). */
export function trenchBass() {
  const a = strip(LINE.z - GUIDE.half - 0.35, TRENCH.bottom + 0.006, 0.16, 1);
  const b = strip(LINE.z + GUIDE.half + 0.25, TRENCH.bottom + 0.006, 0.16, 1);
  return [a, b];
}

function stationSweeps(groups: Groups, i: number) {
  const accent = LANDMARKS[i].accent;
  const E = LINE.edge;
  const B = LINE.back;
  const sp = span(i);
  const hall = span(i, -STATION.half - 0.5, STATION.half + 0.5);
  // platform deck with its ceramic fascia
  add(groups, "dark", bar(sp, E, B, F - 0.9, F), C.deck);
  add(groups, "ceramic", bar(sp, E - 0.06, E, F - 0.95, F + 0.02), colors.ceramic);
  add(groups, "glow", strip(E - 0.066, F - 0.45, 0.04, -2, sp), C.white, 0.7);
  // back wall up to the street, a handrail line and a cove light washing up onto the glass
  add(groups, "dark", bar(hall, B, B + 0.5, F, -0.003), C.panel);
  add(groups, "ceramic", strip(B + 0.25, 0.003, 0.5, 1, hall), colors.ceramic);
  add(groups, "glow", strip(B - 0.006, F + 1.0, 0.04, -2, sp), accent, 0.6);
  add(groups, "glow", strip(B - 0.006, -0.28, 0.06, -2, sp), C.white, 0.8);
  // the lid over the hall, and its lights
  add(groups, "glass", sweep([[B, 0.002], [W, 0.002]], hall), "#8fb8c8");
  add(groups, "glow", strip(B + 0.6, 0.006, 0.07, 1, hall), accent, 0.9);
  for (const z of [-50.6, -47.6]) add(groups, "glow", strip(z, -0.08, 0.12, -1, sp), C.white, 0.5);
}

/** The whole route except the per-station parts (trenchStation). */
export function trenchLine(groups: Groups) {
  channel(groups);
  guideway(groups);
  for (let i = 0; i < STATIONS; i++) stationSweeps(groups, i);
  // ribs in the window glass and across the lid
  const m = new THREE.Matrix4();
  const n = Math.round(CIRCUMFERENCE / RIB);
  for (let k = 0; k < n; k++) {
    const s = (k * CIRCUMFERENCE) / n;
    const inner = inHall(s) ? LINE.back : TRENCH.inner;
    const parts: Part[] = [
      box([0, W + 0.06, TRENCH.bottom], 0.08, 0.08, -TRENCH.bottom - 0.16, "dark", { color: C.graphite, solid: false }),
      box([0, (W + inner) / 2, -0.07], 0.07, inner - W, 0.07, "dark", { color: C.graphite, solid: false }),
    ];
    for (const p of parts) groups.get(p.role)!.push(partGeometry(p, C.cyan, partFrame(s, p, m)));
  }
}

/** One station's short parts, in its own frame (ds from the station centre; z and h absolute). */
export function trenchStation(i: number): Part[] {
  const accent = LANDMARKS[i].accent;
  const E = LINE.edge;
  const B = LINE.back;
  const { half } = STATION;
  const L = LINE.lift;
  const parts: Part[] = [];
  // end walls of the hall, with a lit seam
  for (const side of [-1, 1]) {
    parts.push(box([side * (half + 0.25), (E + B) / 2, F], 0.5, B - E + 0.04, -F - 0.004, "dark", { color: C.panel, solid: false }));
    parts.push(box([side * half, (E + B) / 2, F + 0.06], 0.02, B - E - 0.4, 0.04, "glow", { color: accent, power: 0.7, solid: false }));
  }
  // ceramic ribs on the back wall, clear of the boards
  for (let ds = -22; ds <= 22; ds += 4) {
    if (Math.abs(ds + 9) < 3.2 || Math.abs(ds - 7.5) < 2.8) continue;
    parts.push(box([ds, B - 0.04, F], 0.16, 0.08, -F - 0.01, "ceramic", { solid: false }));
  }
  for (const d of TRAIN_DOORS) parts.push(box([d, SCREEN.z + 0.75, F + 0.003], 1.5, 0.05, 0.004, "glow", { color: C.white, power: 0.45, solid: false }));

  // the lift kiosk: glass from the hall floor up through the lid to a ceramic cap above the street
  parts.push(
    cyl([L.ds, L.z, F], L.r, -F, "glass", { seg: 40 }),
    cyl([L.ds, L.z, 0], L.r, 2.9, "glass", { seg: 40 }),
    cyl([L.ds, L.z, 2.9], L.r + 0.2, 0.32, "ceramic", { seg: 40, solid: false }),
    torus([L.ds, L.z, 3.23], L.r + 0.21, 0.04, "glow", { color: accent }),
    cyl([L.ds, L.z, 0], L.r + 0.35, 0.22, "ceramic", { seg: 40, solid: false }),
    torus([L.ds, L.z, 0.03], L.r + 1.2, 0.05, "glow", { color: accent, power: 0.8 }),
    torus([L.ds, L.z, F + 0.03], L.r + 0.9, 0.04, "glow", { color: accent, power: 0.7 }),
    box([L.ds, L.z + L.r - 0.1, F], 0.1, 0.05, -F + 2.8, "glow", { color: accent, power: 0.8, solid: false }),
  );
  // its doorways: onto the street facing the boulevard (+z), and into the hall facing the platform edge (-z)
  for (const [h0, zf] of [[0.22, L.z + L.r + 0.04], [F, L.z - L.r - 0.04]] as const) {
    for (const side of [-1, 1]) parts.push(box([L.ds + side * 0.95, zf, h0], 0.12, 0.14, 2.5, "dark", { color: C.panel, solid: false }));
    parts.push(box([L.ds, zf + Math.sign(zf - L.z) * 0.06, h0 + 2.5], 2.02, 0.05, 0.08, "glow", { color: accent, power: 1.1, solid: false }));
  }
  // the alley from the boulevard, and a beacon at its mouth
  const z0 = -11;
  const z1 = L.z + L.r + 1.2;
  for (const side of [-1, 1]) parts.push(box([L.ds + side * 2.6, (z0 + z1) / 2, 0.012], 0.12, z0 - z1, 0.02, "glow", { color: accent, power: 0.7, solid: false }));
  parts.push(
    cyl([L.ds - 3.7, z0 - 0.6, 0], 0.16, 5.4, "dark", { color: C.graphite, seg: 12 }),
    box([L.ds - 3.7, z0 - 0.44, 0.6], 0.05, 0.02, 4.4, "glow", { color: accent, power: 0.9, solid: false }),
    sphere([L.ds - 3.7, z0 - 0.6, 5.55], 0.22, "glow", { color: accent, power: 1.4 }),
  );
  return parts;
}
