import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { CIRCUMFERENCE, HALF_WIDTH } from "../ring/geometry";
import { LANDMARKS } from "../districts/landmarks";
import { box, cyl, partFrame, partGeometry, sphere, torus, type Part } from "../districts/parts";
import { LINE, STATION, STATIONS, TRAIN_DOORS, stationS } from "./line";
import { BEAM, C, F, SCREEN, span } from "./kit";
import { add, bar, strip, sweep, type Groups } from "./sweep";

// Wall route: the train hangs from a slim beam high on the tall wall, above the tallest
// rooftops, so no column ever touches the city. The beam is carried by cable-stayed
// arms anchored in a ceramic ledge that runs round the whole wall. Stations are
// galleries cantilevered off the wall (deck, glass screen doors, a canopy under the
// beam); a glass lift runs down the wall face to an alley that opens off the boulevard.
//
// Numbers are in kit.ts (BEAM) and line.ts (LINE); the rest are tunable here.

/** Arms: one roughly every `every` metres, none over a station (it hangs from the canopy). */
const ARM = { every: 30, width: 0.62, depth: 0.42 };
/** The ledge on the wall the arms anchor in. */
const LEDGE = { out: 0.65, h: 0.45 };
const WALL = HALF_WIDTH;

/** The continuous beam, the wall ledge and their light lines. */
function beam(groups: Groups) {
  const z = LINE.z;
  const { bottom: hb, top: ht, half: w, slot } = BEAM;
  // a ceramic box (it has to read against the night, high above the city) with a dark
  // underside and a slot along it for the hanger
  add(groups, "dark", sweep([[z + slot, hb], [z + w, hb]]), C.graphite);
  add(groups, "dark", sweep([[z - w, hb], [z - slot, hb]]), C.graphite);
  add(groups, "ceramic", sweep([[z + w, hb], [z + w, ht - 0.26]]), colors.ceramic);
  add(groups, "ceramic", sweep([[z - w, ht - 0.26], [z - w, hb]]), colors.ceramic);
  // slot walls, dark inside
  add(groups, "dark", sweep([[z - slot, hb], [z - slot, hb + 0.5]]), C.panel);
  add(groups, "dark", sweep([[z + slot, hb + 0.5], [z + slot, hb]]), C.panel);
  // a dark band along the top of each flank, then the ceramic top seen from the far side of the ring overhead
  add(groups, "dark", sweep([[z + w, ht - 0.26], [z + w, ht]]), C.graphite);
  add(groups, "dark", sweep([[z - w, ht], [z - w, ht - 0.26]]), C.graphite);
  add(groups, "ceramic", sweep([[z + w, ht], [z - w, ht]]), colors.ceramic);
  // white LED line low on each flank, cyan along each bottom corner
  for (const side of [-1, 1] as const) {
    add(groups, "glow", strip(z + side * (w + 0.006), ht - 0.13, 0.04, side > 0 ? 2 : -2), C.cyan, 0.9);
    add(groups, "glow", strip(z + side * (w - 0.05), hb - 0.006, 0.05, -1), C.cyan, 0.8);
  }
  // the wall ledge: ceramic, lit underneath so it draws a line of light round the wall
  const lz = WALL - LEDGE.out;
  add(groups, "ceramic", sweep([[WALL, ht], [lz, ht], [lz, ht - LEDGE.h], [WALL, ht - LEDGE.h]]), colors.ceramic);
  add(groups, "glow", strip(lz + 0.12, ht - LEDGE.h - 0.006, 0.06, -1), C.cyan, 0.6);
  add(groups, "glow", strip(lz - 0.006, ht - LEDGE.h / 2, 0.035, -2), C.white, 0.55);
}

/** The bass-lit strip in the beam's slot (its own mesh, so its material can pulse). */
export function wallBass() {
  return strip(LINE.z, BEAM.bottom + 0.48, slotGlowW(), -1);
}
const slotGlowW = () => BEAM.slot * 2 - 0.04;

function arm(): Part[] {
  const z = LINE.z;
  const tip = z - BEAM.half + 0.25;
  const root = WALL - LEDGE.out;
  const top = BEAM.top;
  // the stay: from the blade's tip up to an anchor plate on the wall
  const anchor = { z: WALL - 0.3, h: top + 4.6 };
  const dz = anchor.z - tip;
  const dh = anchor.h - (top + ARM.depth);
  return [
    box([0, (tip + root) / 2, top], ARM.width, root - tip, ARM.depth, "ceramic", { solid: false }),
    box([0, (z + BEAM.half + root) / 2, top - 0.006], 0.08, root - z - BEAM.half, 0.012, "glow", { color: C.cyan, power: 0.8, solid: false }),
    cyl([0, tip, top + ARM.depth], 0.075, Math.hypot(dz, dh), "ceramic", { rot: [Math.atan2(dz, dh), 0, 0], seg: 10, solid: false }),
    box([0, WALL - 0.25, anchor.h - 1.1], 0.9, 0.5, 1.7, "dark", { color: C.graphite, solid: false }),
    torus([0, WALL - 0.51, anchor.h - 0.3], 0.26, 0.03, "glow", { axis: "z", color: C.cyan, power: 0.9, solid: false }),
    sphere([0, tip, top + ARM.depth + 0.04], 0.09, "glow", { color: C.white, power: 1.2 }),
    sphere([0, tip, top - 0.12], 0.07, "glow", { color: C.marker, power: 1.1 }),
  ];
}

/** Arm positions round the ring, skipping the stations. */
function armSs() {
  const n = Math.round(CIRCUMFERENCE / ARM.every);
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const s = ((k + 0.5) * CIRCUMFERENCE) / n;
    let near = false;
    for (let i = 0; i < STATIONS; i++) {
      const d = Math.abs(((s - stationS(i) + CIRCUMFERENCE * 1.5) % CIRCUMFERENCE) - CIRCUMFERENCE / 2);
      if (d < STATION.half + 4) near = true;
    }
    if (!near) out.push(s);
  }
  return out;
}

/** A station's long pieces, swept so they follow the curve exactly. */
function stationSweeps(groups: Groups, i: number) {
  const accent = LANDMARKS[i].accent;
  const E = LINE.edge;
  const B = LINE.back;
  const sp = span(i);
  // deck, cantilevered off the wall, with a ceramic fascia and lights underneath for the city below
  add(groups, "dark", bar(sp, E, WALL, F - 0.7, F), C.deck);
  add(groups, "ceramic", bar(sp, E - 0.06, E, F - 0.78, F + 0.02), colors.ceramic);
  add(groups, "glow", strip(E - 0.066, F - 0.42, 0.04, -2, sp), C.white, 0.7);
  for (const z of [55.3, 57.7]) add(groups, "glow", strip(z, F - 0.706, 0.12, -1, sp), C.white, 0.6);
  add(groups, "glow", strip(E + 0.2, F - 0.706, 0.06, -1, sp), accent, 0.9);
  // back wall: dark panels, a handrail line and a cove light up top
  add(groups, "dark", bar(sp, B, WALL, F, F + 4.05), C.panel);
  add(groups, "glow", strip(B - 0.006, F + 1.0, 0.04, -2, sp), C.white, 0.5);
  add(groups, "glow", strip(B - 0.006, F + 3.92, 0.06, -2, sp), accent, 0.75);
  // canopy under the beam: dark underside, ceramic top, lit front edge, linear lights
  const cp = span(i, -STATION.half - 1, STATION.half + 1);
  const front = LINE.z + BEAM.half + 0.2;
  add(groups, "dark", bar(cp, front, WALL, F + 4.05, F + 4.3), C.deck);
  add(groups, "ceramic", bar(cp, front, WALL, F + 4.3, F + 4.44), colors.ceramic);
  add(groups, "glow", strip(front - 0.006, F + 4.18, 0.05, -2, cp), accent, 1);
  for (const z of [55.6, 58.3]) add(groups, "glow", strip(z, F + 4.044, 0.14, -1, sp), C.white, 0.55);
}

/** The whole route except the per-station parts (wallStation). */
export function wallLine(groups: Groups) {
  beam(groups);
  const m = new THREE.Matrix4();
  for (const s of armSs()) for (const p of arm()) groups.get(p.role)!.push(partGeometry(p, C.cyan, partFrame(s, p, m)));
  for (let i = 0; i < STATIONS; i++) stationSweeps(groups, i);
}

/** One station's short parts, in its own frame (ds from the station centre; z and h absolute). */
export function wallStation(i: number): Part[] {
  const accent = LANDMARKS[i].accent;
  const E = LINE.edge;
  const B = LINE.back;
  const { half } = STATION;
  const L = LINE.lift;
  const parts: Part[] = [];
  // glass ends
  for (const side of [-1, 1]) {
    parts.push(box([side * (half - 0.04), (SCREEN.z + B) / 2, F], 0.05, B - SCREEN.z, SCREEN.h, "glass", { solid: false }));
    parts.push(box([side * (half - 0.04), (SCREEN.z + B) / 2, F + SCREEN.h], 0.07, B - SCREEN.z, 0.04, "glow", { color: C.white, power: 0.55, solid: false }));
  }
  // ceramic ribs on the back wall, clear of the boards and the lift
  for (let ds = -22; ds <= 22; ds += 4) {
    if (Math.abs(ds + 9) < 3.2 || Math.abs(ds - 7.5) < 2.8 || Math.abs(ds - L.ds) < 2) continue;
    parts.push(box([ds, B - 0.04, F], 0.16, 0.08, 4.05, "ceramic", { solid: false }));
  }
  // struts under the deck, into the wall
  for (const ds of [-18, -6, 6, 18]) {
    const from = { z: WALL - 0.25, h: F - 5.3 };
    const to = { z: E + 0.6, h: F - 0.72 };
    parts.push(box([ds, from.z, from.h], 0.46, 0.46, Math.hypot(to.z - from.z, to.h - from.h), "ceramic", {
      rot: [Math.atan2(to.z - from.z, to.h - from.h), 0, 0],
      solid: false,
    }));
    parts.push(box([ds, WALL - 0.2, from.h - 0.7], 0.9, 0.4, 1.3, "dark", { color: C.graphite, solid: false }));
  }
  // waiting marks on the floor in front of each door
  for (const d of TRAIN_DOORS) parts.push(box([d, SCREEN.z + 0.75, F + 0.003], 1.5, 0.05, 0.004, "glow", { color: C.white, power: 0.45, solid: false }));

  // the lift: a glass shaft down the wall, rings in the district colour, a light spine on its wall side
  parts.push(
    cyl([L.ds, L.z, 0], L.r + 0.75, 0.4, "dark", { seg: 40, color: C.graphite, solid: false }),
    cyl([L.ds, L.z, 0.4], L.r, F + 3 - 0.4, "glass", { seg: 40 }),
    box([L.ds, L.z + L.r - 0.12, 0.4], 0.1, 0.05, F + 2.6, "glow", { color: accent, power: 0.8, solid: false }),
    cyl([L.ds, L.z, F + 3], L.r + 0.22, 0.36, "ceramic", { seg: 40, solid: false }),
    torus([L.ds, L.z, F + 3.37], L.r + 0.23, 0.04, "glow", { color: accent }),
    torus([L.ds, L.z, 0.03], L.r + 1.3, 0.05, "glow", { color: accent, power: 0.8 }),
  );
  for (let h = 8; h < F - 2; h += 8) parts.push(torus([L.ds, L.z, h], L.r + 0.02, 0.03, "glow", { color: accent, power: 0.55 }));
  // its doorways: at the street, and onto the platform (both face the city, -z)
  for (const h0 of [0.4, F]) {
    for (const side of [-1, 1]) parts.push(box([L.ds + side * 1.0, L.z - L.r - 0.04, h0], 0.12, 0.14, 2.6, "dark", { color: C.panel, solid: false }));
    parts.push(box([L.ds, L.z - L.r - 0.1, h0 + 2.6], 2.12, 0.05, 0.08, "glow", { color: accent, power: 1.1, solid: false }));
  }
  // the alley from the boulevard: lines in the floor leading to the lift, a beacon at its mouth
  const z0 = 11;
  const z1 = L.z - L.r - 1.2;
  for (const side of [-1, 1]) parts.push(box([L.ds + side * 2.6, (z0 + z1) / 2, 0.012], 0.12, z1 - z0, 0.02, "glow", { color: accent, power: 0.7, solid: false }));
  parts.push(
    cyl([L.ds + 3.7, z0 + 0.6, 0], 0.16, 5.4, "dark", { color: C.graphite, seg: 12 }),
    box([L.ds + 3.7, z0 + 0.44, 0.6], 0.05, 0.02, 4.4, "glow", { color: accent, power: 0.9, solid: false }),
    sphere([L.ds + 3.7, z0 + 0.6, 5.55], 0.22, "glow", { color: accent, power: 1.4 }),
  );
  return parts;
}
