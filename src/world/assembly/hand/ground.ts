import { BODY_R, type WheelBody } from "../../bot/wheel";
import { deltaS, wrapS } from "../../ring/geometry";
import { districtCenter } from "../../ring/layout";
import { HAND } from "./config";

// Where Lyra can go round the giant hand: the boarding deck is a low step her wheel climbs; the guard rail
// (and with it the whole hatch), the console and the letters keep her out. On the ride itself the visit
// places her (ride.ts). Everything is in the model's frame: x along the ring (ds = -x), y to the boulevard.

export const HAND_S = districtCenter(HAND.district) + HAND.ds;

/** a place on the ring in the model's frame */
export const toModel = (s: number, z: number) => [-deltaS(HAND_S, s), z - HAND.z] as const;

type Edge = { x: number; y: number; nx: number; ny: number };
type Solid = { edges: Edge[]; h: number };

/** the outward sides of a convex outline (either way round) */
function edges(p: readonly (readonly [number, number])[]): Edge[] {
  const area = p.reduce((a, [x, y], i) => a + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0);
  return p.map(([x, y], i) => {
    const [u, v] = p[(i + 1) % p.length];
    const l = Math.hypot(u - x, v - y) * Math.sign(area);
    return { x, y, nx: (v - y) / l, ny: (x - u) / l };
  });
}

const SOLIDS: Solid[] = [
  { edges: edges(HAND.rail), h: Infinity },
  ...HAND.blocks.map(({ x, y, h }) => ({ edges: edges([[x[0], y[0]], [x[1], y[0]], [x[1], y[1]], [x[0], y[1]]]), h })),
];
/** nothing of it lies further off than this (m) */
const REACH = 24;

const climb = (d: number) => HAND.deck.h * Math.max(0, 1 - d / HAND.deck.ramp);

/** how high the deck lifts a wheel at a place */
export function deckAt(x: number, y: number) {
  const D = HAND.deck;
  const out = Math.max(Math.abs(x) - D.x, D.y[0] - y, y - D.y[1], 0);
  return climb(out);
}

/** the way over the bridge and onto the palm while it lies level with the deck */
export function bridgeAt(x: number, y: number) {
  const fall = (from: number, a: number, b: number, run: number) => a + (b - a) * Math.min(1, Math.max(0, (from - y) / run));
  if (y > 7.15) return deckAt(x, y);
  return y > 3.1 ? fall(7.15, HAND.deck.h, 0.09, 0.25) : fall(3.1, 0.09, 0.02, 0.8);
}

export function handGround(b: WheelBody) {
  const [x, y] = toModel(b.s, b.z);
  return Math.abs(x) > REACH || Math.abs(y) > REACH ? 0 : deckAt(x, y);
}

/** keeps her out of what is solid there: straight out through its nearest side; the push's way (s, z) */
export function collideHand(b: WheelBody): { nx: number; nz: number } | null {
  let [x, y] = toModel(b.s, b.z);
  if (Math.abs(x) > REACH || Math.abs(y) > REACH) return null;
  let nx = 0;
  let nz = 0;
  for (const s of SOLIDS) {
    if (b.h - BODY_R > s.h) continue;
    // how far outside each side she is: inside all of them, the least of it is the way out
    const out = s.edges.map((e) => (x - e.x) * e.nx + (y - e.y) * e.ny - BODY_R);
    const most = Math.max(...out);
    if (most >= 0) continue;
    const e = s.edges[out.indexOf(most)];
    x -= e.nx * most;
    y -= e.ny * most;
    nx -= e.nx;
    nz += e.ny;
  }
  if (!nx && !nz) return null;
  b.s = wrapS(HAND_S - x);
  b.z = HAND.z + y;
  return { nx, nz };
}

/** whether the visitor's camera would stand in the console, the letters, the forearm or the hand */
export function handBlocks(s: number, z: number, h: number) {
  const [x, y] = toModel(s, z);
  if (Math.abs(x) > REACH || Math.abs(y) > REACH) return false;
  const A = HAND.arm;
  if (h < 18 && Math.hypot(x, y - A.y) < (h < A.top ? A.r : A.hand)) return true;
  return HAND.blocks.some((b) => h < b.h + 0.2 && x > b.x[0] - 0.2 && x < b.x[1] + 0.2 && y > b.y[0] - 0.2 && y < b.y[1] + 0.2);
}
