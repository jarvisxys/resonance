import { HALF_WIDTH, WINDOW_EDGE, deltaS } from "../ring/geometry";
import { nearbyBuildings } from "../ring/layout";
import { PROBE_RADIUS } from "./physics";

// A way across the street for Lyra when something else drives her (the message desk, comms/writer.ts).
// It goes round whatever is solid there, the same boxes she collides with: the shortest way past their
// corners, the turns rounded, then run at a pace that eases off in the bends.
//
// Places are flat: x along the ring from `s0`, z across it.

export type Spot = { x: number; z: number };
/** something solid, on the same flat plan */
export type Box = { x0: number; x1: number; z0: number; z1: number };

export const ROUTE = {
  /** room she keeps from anything solid, over her own radius (m); how far round the place to look (m) */
  margin: 0.2,
  reach: 20,
  /** how wide a turn is rounded (m) */
  round: 1.1,
  /** top speed (m/s), how hard she pulls away and brakes, and how hard she leans into a bend (m/s²) */
  top: 4.4,
  pull: 5.5,
  brake: 4.2,
  side: 5.5,
  /** the least speed on the way (m/s), and the spacing of its points (m) */
  least: 0.35,
  step: 0.08,
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** the solid boxes near a place (and any `more`), each grown by the room she needs */
function solids(s0: number, more: Box[] = []): Box[] {
  const r = PROBE_RADIUS + ROUTE.margin;
  const near = nearbyBuildings(s0).flatMap((b) => {
    const x = deltaS(s0, b.s);
    if (Math.abs(x) > ROUTE.reach + b.ls / 2) return [];
    return [{ x0: x - b.ls / 2, x1: x + b.ls / 2, z0: b.z - b.lz / 2, z1: b.z + b.lz / 2 }];
  });
  return [...near, ...more].map((b) => ({ x0: b.x0 - r, x1: b.x1 + r, z0: b.z0 - r, z1: b.z1 + r }));
}

const inside = (p: Spot, b: Box, e = 1e-3) => p.x > b.x0 + e && p.x < b.x1 - e && p.z > b.z0 + e && p.z < b.z1 - e;

/** whether the straight line from a to c goes through the box */
function through(a: Spot, c: Spot, b: Box) {
  const e = 1e-3;
  let t0 = 0;
  let t1 = 1;
  for (const [p, d, lo, hi] of [
    [a.x, c.x - a.x, b.x0 + e, b.x1 - e],
    [a.z, c.z - a.z, b.z0 + e, b.z1 - e],
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (p <= lo || p >= hi) return false;
      continue;
    }
    const u = (lo - p) / d;
    const v = (hi - p) / d;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
    if (t0 >= t1) return false;
  }
  return true;
}

/** the nearest place clear of every box (she may be leaning on one as she sets off) */
function clear(p: Spot, boxes: Box[]): Spot {
  let at = p;
  for (let k = 0; k < 6; k++) {
    const b = boxes.find((q) => inside(at, q));
    if (!b) break;
    const outs: Spot[] = [
      { x: b.x0 - 0.01, z: at.z },
      { x: b.x1 + 0.01, z: at.z },
      { x: at.x, z: b.z0 - 0.01 },
      { x: at.x, z: b.z1 + 0.01 },
    ];
    const free = outs.filter((o) => !boxes.some((q) => inside(o, q)));
    const from = at;
    at = (free.length ? free : outs).reduce((m, o) => (Math.hypot(o.x - from.x, o.z - from.z) < Math.hypot(m.x - from.x, m.z - from.z) ? o : m));
  }
  return at;
}

/** the corners to pass from a to c: the shortest way (Dijkstra over the boxes' corners) */
function corners(a: Spot, c: Spot, boxes: Box[]): Spot[] {
  const open = (p: Spot, q: Spot) => !boxes.some((b) => through(p, q, b));
  if (open(a, c)) return [a, c];
  const o = 0.02;
  const nodes: Spot[] = [a, c];
  for (const b of boxes)
    for (const x of [b.x0 - o, b.x1 + o])
      for (const z of [b.z0 - o, b.z1 + o]) {
        const p = { x, z };
        if (z > WINDOW_EDGE + 1.1 && z < HALF_WIDTH - 1.5 && !boxes.some((q) => inside(p, q))) nodes.push(p);
      }
  const cost = nodes.map(() => Infinity);
  const from = nodes.map(() => -1);
  const done = nodes.map(() => false);
  cost[0] = 0;
  for (;;) {
    let i = -1;
    for (let k = 0; k < nodes.length; k++) if (!done[k] && cost[k] < Infinity && (i < 0 || cost[k] < cost[i])) i = k;
    if (i < 0) return [a, c]; // shut in: straight there
    if (i === 1) break;
    done[i] = true;
    for (let k = 0; k < nodes.length; k++) {
      if (done[k]) continue;
      const d = cost[i] + Math.hypot(nodes[k].x - nodes[i].x, nodes[k].z - nodes[i].z);
      if (d < cost[k] && open(nodes[i], nodes[k])) {
        cost[k] = d;
        from[k] = i;
      }
    }
  }
  const way: Spot[] = [];
  for (let i = 1; i >= 0; i = from[i]) way.unshift(nodes[i]);
  return way;
}

/** rounds the turns of a line of places, and puts points along it `step` apart */
function rounded(line: Spot[]): Spot[] {
  const fine: Spot[] = [line[0]];
  const along = (p: Spot, q: Spot, d: number) => {
    const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    return { x: p.x + ((q.x - p.x) * d) / l, z: p.z + ((q.z - p.z) * d) / l };
  };
  for (let i = 1; i < line.length - 1; i++) {
    const [p, q, r] = [line[i - 1], line[i], line[i + 1]];
    const cut = Math.min(ROUTE.round, Math.hypot(q.x - p.x, q.z - p.z) * 0.48, Math.hypot(r.x - q.x, r.z - q.z) * 0.48);
    const [a, b] = [along(q, p, cut), along(q, r, cut)];
    for (let k = 0; k <= 12; k++) {
      const u = k / 12;
      const v = 1 - u;
      fine.push({ x: v * v * a.x + 2 * v * u * q.x + u * u * b.x, z: v * v * a.z + 2 * v * u * q.z + u * u * b.z });
    }
  }
  fine.push(line[line.length - 1]);
  // even spacing
  const out: Spot[] = [fine[0]];
  let left = ROUTE.step;
  for (let i = 1; i < fine.length; i++) {
    let p = fine[i - 1];
    const q = fine[i];
    let d = Math.hypot(q.x - p.x, q.z - p.z);
    while (d >= left) {
      p = along(p, q, left);
      out.push(p);
      d -= left;
      left = ROUTE.step;
    }
    left -= d;
  }
  out.push(fine[fine.length - 1]);
  return out;
}

export class Route {
  /** metres, and seconds from standing to standing */
  readonly length: number;
  readonly time: number;
  /** which way she must face to set off (radians, as probe.yaw) */
  readonly heading: number;
  private at: Spot[];
  private run: number[] = [0];
  private v: number[];
  private t: number[] = [0];

  /** from a place, round what is solid, to `via`, then straight on to `end` (which may be closer to
   *  something solid than she would pass it). `solid`: what else stands there; `top`: another top speed */
  constructor(s0: number, from: Spot, via: Spot, end: Spot, { solid, top = ROUTE.top }: { solid?: Box[]; top?: number } = {}) {
    const boxes = solids(s0, solid);
    const start = clear(from, boxes);
    const line = [from, ...corners(start, via, boxes), end].filter((p, i, a) => !i || Math.hypot(p.x - a[i - 1].x, p.z - a[i - 1].z) > 0.02);
    if (line.length < 2) line.push({ x: end.x, z: end.z - 0.001 });
    const P = (this.at = rounded(line));
    const n = P.length;
    for (let i = 1; i < n; i++) this.run.push(this.run[i - 1] + Math.max(1e-5, Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z)));
    this.length = this.run[n - 1];
    this.heading = this.way(0);
    // the pace: as fast as each bend allows, then no quicker than she can pull away or brake
    const R = ROUTE;
    const v = (this.v = P.map((_, i) => {
      const a = Math.max(0, i - 4);
      const b = Math.min(n - 2, i + 3);
      const bend = Math.abs(wrap(this.way(b) - this.way(a))) / Math.max(0.05, this.run[b] - this.run[a]);
      return Math.min(top, Math.sqrt(R.side / Math.max(bend, 1e-3)));
    }));
    v[0] = v[n - 1] = R.least;
    for (let i = 1; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * R.pull * (this.run[i] - this.run[i - 1])));
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * R.brake * (this.run[i + 1] - this.run[i])));
    for (let i = 1; i < n; i++) this.t.push(this.t[i - 1] + (2 * (this.run[i] - this.run[i - 1])) / (v[i] + v[i - 1]));
    this.time = this.t[n - 1];
  }

  private way(i: number) {
    const k = clamp(i, 0, this.at.length - 2);
    return Math.atan2(this.at[k + 1].z - this.at[k].z, this.at[k + 1].x - this.at[k].x);
  }

  /** where she is t seconds after setting off: the place, which way she faces, her speed */
  get(t: number) {
    const n = this.at.length;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (this.t[m] <= t) lo = m;
      else hi = m;
    }
    const k = clamp((t - this.t[lo]) / Math.max(1e-6, this.t[hi] - this.t[lo]), 0, 1);
    const [a, b] = [this.at[lo], this.at[hi]];
    const w = this.way(lo);
    return {
      x: a.x + (b.x - a.x) * k,
      z: a.z + (b.z - a.z) * k,
      yaw: w + wrap(this.way(lo + 1) - w) * k,
      v: this.v[lo] + (this.v[hi] - this.v[lo]) * k,
    };
  }
}
