import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { LANDMARKS } from "../districts/landmarks";
import { box, footprint, mergeByRole, partFrame, partGeometry, type Clear, type Part } from "../districts/parts";
import { LINE, ROUTE, STATION, STATIONS, TRAIN_DOORS, stationS } from "./line";
import { BENCH, C, F, SCREEN, TRENCH, benchZ, span } from "./kit";
import { add, bar, newGroups, strip, type Groups } from "./sweep";
import { wallLine, wallStation } from "./routeWall";
import { trenchLine, trenchStation } from "./routeTrench";

// The Loop line's static geometry, built once: the route's track (routeWall.ts or
// routeTrench.ts) and, at every station, the parts both routes share: the platform
// edge with its glass screen doors (the sliding leaves are drawn in ScreenDoors.tsx),
// and the frames of the district and next-train boards (Maglev.tsx draws their faces).

/** Spans of fixed glass between the door openings, from the station centre. */
function fixedPanels(): [number, number][] {
  const out: [number, number][] = [];
  let at = -STATION.half;
  for (const d of TRAIN_DOORS) {
    out.push([at, d - SCREEN.gap / 2 - 0.1]);
    at = d + SCREEN.gap / 2 + 0.1;
  }
  out.push([at, STATION.half]);
  return out;
}

/** The screen-door line, its header and the platform edge lights: the same on both routes. */
function platformEdge(groups: Groups, i: number) {
  const accent = LANDMARKS[i].accent;
  const z = SCREEN.z;
  for (const [a, b] of fixedPanels()) add(groups, "glass", bar(span(i, a, b), z - 0.02, z + 0.02, F, F + SCREEN.h), "#8fb8c8");
  // header over the doors, with the district's colour along its face and a white line under it
  add(groups, "dark", bar(span(i), z - 0.1, z + 0.12, F + SCREEN.header, F + SCREEN.header + 0.34), C.deck);
  add(groups, "glow", strip(z - 0.106, F + SCREEN.header + 0.2, 0.05, -2, span(i)), accent, 1);
  add(groups, "glow", strip(z, F + SCREEN.header - 0.004, 0.04, -1, span(i)), C.white, 0.6);
  // edge of the platform floor: a lit line and the ceramic tactile strip
  add(groups, "glow", strip(z + 0.3, F + 0.004, 0.08, 1, span(i)), accent, 0.9);
  add(groups, "ceramic", strip(z + 0.95, F + 0.003, 0.5, 1, span(i)), colors.ceramic);
}

/** Posts at every door opening (short parts: plain boxes are fine). */
function doorPosts(i: number): Part[] {
  const accent = LANDMARKS[i].accent;
  const parts: Part[] = [];
  for (const d of TRAIN_DOORS) {
    for (const side of [-1, 1]) {
      const x = d + side * (SCREEN.gap / 2 + 0.05);
      parts.push(box([x, SCREEN.z, F], 0.1, 0.18, SCREEN.header, "dark", { color: C.panel, solid: false }));
      parts.push(box([x - side * 0.051, SCREEN.z - 0.04, F + 0.1], 0.012, 0.03, SCREEN.h - 0.2, "glow", { color: C.white, power: 0.55, solid: false }));
    }
    // over each opening, a small lamp in the district colour
    parts.push(box([d, SCREEN.z - 0.11, F + SCREEN.header + 0.04], 0.9, 0.02, 0.06, "glow", { color: accent, power: 1.2, solid: false }));
  }
  return parts;
}

/** Benches against the back wall: a ceramic seat floating on a dark spine, lit underneath in the district colour. */
function benches(i: number): Part[] {
  const accent = LANDMARKS[i].accent;
  const { z0, z1 } = benchZ();
  const zc = (z0 + z1) / 2;
  const front = Math.sign(z0 - z1); // toward the platform edge
  const wall = z1; // the bench's back, against the wall
  return BENCH.at.flatMap((ds) => [
    box([ds, zc - front * 0.06, F], BENCH.len - 1, 0.24, BENCH.seat - 0.1, "dark", { color: C.graphite, solid: false }),
    box([ds, zc, F + BENCH.seat - 0.1], BENCH.len, BENCH.depth, 0.1, "ceramic", { solid: false }),
    // backrest: a ceramic panel on the wall, a light line where it meets the seat
    box([ds, wall + front * 0.05, F + BENCH.seat + 0.06], BENCH.len, 0.1, 0.46, "ceramic", { solid: false }),
    box([ds, wall + front * 0.105, F + BENCH.seat + 0.02], BENCH.len - 0.3, 0.012, 0.022, "glow", { color: C.white, power: 0.5, solid: false }),
    box([ds, zc + front * (BENCH.depth / 2 - 0.05), F + BENCH.seat - 0.115], BENCH.len - 0.24, 0.03, 0.014, "glow", { color: accent, power: 1.1, solid: false }),
    box([ds, zc - front * 0.06, F + 0.004], BENCH.len - 0.7, 0.5, 0.004, "glow", { color: accent, power: 0.22, solid: false }),
  ]);
}

// ---------------------------------------------------------------- boards

export type BoardKind = "district" | "clock" | "map";
export type Board = { i: number; kind: BoardKind; ds: number; z: number; h: number; w: number; hgt: number; face: 1 | -1 };

const WALL_BOARDS: Omit<Board, "i">[] = [
  // above the beam, facing the city: the station's name, read from the street far below
  { kind: "district", ds: 0, z: LINE.z - 0.4, h: F + 9.4, w: 10, hgt: 5, face: -1 },
  // on the platform's back wall, facing the people waiting
  { kind: "district", ds: -9, z: LINE.back - 0.03, h: F + 2.25, w: 5.2, hgt: 2.6, face: -1 },
  { kind: "clock", ds: 7.5, z: LINE.back - 0.03, h: F + 2.25, w: 4.4, hgt: 2.2, face: -1 },
  // the line map (lineMap.ts), between the ribs
  { kind: "map", ds: 16, z: LINE.back - 0.03, h: F + 2.05, w: 2.4, hgt: 2.4, face: -1 },
];
const TRENCH_BOARDS: Omit<Board, "i">[] = [
  { kind: "district", ds: -9, z: LINE.back - 0.03, h: F + 2.15, w: 5.2, hgt: 2.6, face: -1 },
  { kind: "clock", ds: 7.5, z: LINE.back - 0.03, h: F + 2.15, w: 4.4, hgt: 2.2, face: -1 },
  { kind: "map", ds: 16, z: LINE.back - 0.03, h: F + 2.05, w: 2.4, hgt: 2.4, face: -1 },
  // at street level beside the lift kiosk, facing the boulevard
  { kind: "clock", ds: 3.2, z: LINE.lift.z + 1.2, h: 2.2, w: 2.4, hgt: 1.2, face: 1 },
];

export const boards = (): Board[] =>
  (ROUTE === "wall" ? WALL_BOARDS : TRENCH_BOARDS).flatMap((b) => Array.from({ length: STATIONS }, (_, i) => ({ ...b, i })));

/** Frames behind every board (a standing post for the street one). */
function boardFrames(i: number): Part[] {
  return boards()
    .filter((b) => b.i === i)
    .flatMap((b) => {
      const parts: Part[] = [box([b.ds, b.z - b.face * 0.09, b.h - b.hgt / 2 - 0.18], b.w + 0.36, 0.14, b.hgt + 0.36, "dark", { color: C.panel, solid: false })];
      if (b.h - b.hgt / 2 < 3) parts.push(box([b.ds, b.z - b.face * 0.12, 0], 0.16, 0.12, b.h - b.hgt / 2, "dark", { color: C.panel, solid: false }));
      return parts;
    });
}

// ---------------------------------------------------------------- assembly

const stationParts = (i: number): Part[] => [...doorPosts(i), ...boardFrames(i), ...benches(i), ...(ROUTE === "wall" ? wallStation(i) : trenchStation(i))];

/** All static geometry of the line, merged by material role. */
export function buildStructure() {
  const groups = newGroups();
  if (ROUTE === "wall") wallLine(groups);
  else trenchLine(groups);
  const m = new THREE.Matrix4();
  for (let i = 0; i < STATIONS; i++) {
    platformEdge(groups, i);
    for (const p of stationParts(i)) groups.get(p.role)!.push(partGeometry(p, LANDMARKS[i].accent, partFrame(stationS(i), p, m)));
  }
  return mergeByRole(groups);
}

/** Solid footprints at street level (lift shafts, beacons) for the Probe and the camera. */
export function lineColliders() {
  const out: { s: number; z: number; ls: number; lz: number; h: number }[] = [];
  for (let i = 0; i < STATIONS; i++) {
    for (const p of stationParts(i)) {
      if (p.at[2] < -0.5) continue; // down in a trench hall: decks.ts handles those
      const f = footprint(p);
      if (f) out.push({ s: stationS(i) + f.ds, z: f.z, ls: f.ls, lz: f.lz, h: f.h });
    }
  }
  return out;
}

/** Where the city must leave room for the line (district frame): a lane from the boulevard to each lift. */
export const STATION_CLEAR: Clear[] =
  ROUTE === "wall"
    ? [{ ds: [STATION.offset - 5.5, STATION.offset + 5.5], z: [9, 60] }]
    : [
        { ds: [STATION.offset - 5.5, STATION.offset + 5.5], z: [-58, -9] },
        { ds: [STATION.offset - STATION.half - 2, STATION.offset + STATION.half + 2], z: [-58, -44] },
      ];

/** Trench route: where the street floor opens for the channel and the station halls (Surface.tsx). */
export function floorCut() {
  if (ROUTE !== "trench") return null;
  return {
    inner: TRENCH.inner,
    halls: Array.from({ length: STATIONS }, (_, i) => ({ span: span(i, -STATION.half - 0.5, STATION.half + 0.5), z: LINE.back })),
  };
}
