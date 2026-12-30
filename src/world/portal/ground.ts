import { REST, type WheelBody } from "../bot/wheel";
import { deltaS, wrapS } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { PORTAL as P } from "./config";

// Where Lyra can drive at the portal tower: a height map in the model's frame (config.ts). The ramp
// up the middle of the steps is the way up; the steps themselves are a hop each (0.2 m), never a
// roll; the stone, the gate, the parapets, the signs and the rocks are walls. The ring's lower arc
// closes the arch, so she only goes through the gate by flying (the portal, next).

const S0 = districtCenter(P.district) + P.ds;
/** a solid thing (a wall at any height) */
const SOLID = Infinity;
/** how much higher she can roll onto without a hop (the ramp climbs ~0.02 m per substep) */
const STEP_UP = 0.12;
const BOUNDS = { x: 26, y0: -22, y1: 34 };

/** the model frame's (x, y) for a ring position */
const local = (s: number, z: number) => [deltaS(S0, s), P.z - z] as const;

/** in a rectangle of size w x d, centred at (cx, cy), turned by `rot` (about up, as in Blender) */
function inBox(x: number, y: number, cx: number, cy: number, rot: number, w: number, d: number) {
  const dx = x - cx;
  const dy = y - cy;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return Math.abs(dx * c + dy * s) < w / 2 && Math.abs(-dx * s + dy * c) < d / 2;
}

/** the walkable height at (x, y), SOLID inside walls, 0 on the open street */
export function surface(x: number, y: number): number {
  if (Math.abs(x) > BOUNDS.x || y < BOUNDS.y0 || y > BOUNDS.y1) return 0;
  const ax = Math.abs(x);
  const St = P.steps;
  const foot = P.landing.y1 + St.n * St.tread;
  // the signs (each turned toward its own side: the right one by -turn)
  for (const side of [1, -1])
    if (inBox(x, y, side * P.signs.x, P.signs.y, -side * P.signs.turn, P.signs.w, P.signs.d)) return SOLID;
  for (const [rx, ry, r] of P.rocks) if ((x - rx) ** 2 + (y - ry) ** 2 < r * r) return SOLID;
  if (((x - P.shard.x) / P.shard.a) ** 2 + ((y - P.shard.y) / P.shard.b) ** 2 < 1) return SOLID;
  // parapets, the strut feet on the landing
  if (ax > P.parapet.x0 && ax <= P.parapet.x1 && y >= P.parapet.y0 && y <= foot) return SOLID;
  if (Math.abs(ax - P.struts.x) < P.struts.hx && Math.abs(y - P.struts.y) < P.struts.hy) return SOLID;
  if (ax <= P.parapet.x0) {
    // the landing, and the gate's footing behind it
    if (y >= P.parapet.y0 && y < P.landing.y0) return SOLID;
    if (y >= P.landing.y0 && y < P.landing.y1) return P.floor;
    if (y >= P.landing.y1 && y <= foot) {
      const ramp = (P.floor * (foot - y)) / (foot - P.landing.y1);
      if (ax <= St.ramp) return ramp;
      if (ax <= St.ramp + St.curb) return ramp + St.curbH;
      const i = Math.min(St.n - 1, Math.floor((y - P.landing.y1) / St.tread));
      return P.floor - i * St.rise;
    }
  }
  // the landing's block, wider than the parapets (a 2 m ledge from the street)
  if (ax <= P.landingBox && y >= P.parapet.y0 && y < P.landing.y1) return P.floor;
  if ((x / P.plinth.a) ** 2 + (y / P.plinth.b) ** 2 < 1) return SOLID;
  return 0;
}

/** the tower's ground under her (0 where it's the street, or where she's somehow in a wall) */
export function portalGround(b: WheelBody) {
  const [x, y] = local(b.s, b.z);
  const h = surface(x, y);
  return Number.isFinite(h) ? h : b.ground;
}

const prev = { x: NaN, y: NaN };

/** keeps her out of the tower's walls and off steps she would have to hop: undoes the move along
 *  whichever axis carried her in (so she slides along walls), returns the push normal (s, z) */
export function collidePortal(b: WheelBody): { nx: number; nz: number } | null {
  const [x, y] = local(b.s, b.z);
  if (Math.abs(x) > BOUNDS.x + 2 || y < BOUNDS.y0 - 2 || y > BOUNDS.y1 + 2) {
    prev.x = NaN;
    return null;
  }
  // how high her wheel is: on the ground, or higher in a hop
  const reach = Math.max(b.ground, b.h - REST) + STEP_UP;
  const ok = (px: number, py: number) => surface(px, py) <= reach;
  let out: { nx: number; nz: number } | null = null;
  const fresh = Number.isNaN(prev.x) || Math.hypot(x - prev.x, y - prev.y) > 2;
  if (!ok(x, y) && !fresh && ok(prev.x, prev.y)) {
    let nx = x;
    let ny = y;
    if (ok(prev.x, y)) nx = prev.x;
    else if (ok(x, prev.y)) ny = prev.y;
    else {
      nx = prev.x;
      ny = prev.y;
    }
    const dx = nx - x;
    const dy = ny - y;
    const l = Math.hypot(dx, dy) || 1;
    // the model's y runs toward the boulevard, the ring's z the other way
    out = { nx: dx / l, nz: -dy / l };
    b.s = wrapS(S0 + nx);
    b.z = P.z - ny;
    prev.x = nx;
    prev.y = ny;
    return out;
  }
  prev.x = x;
  prev.y = y;
  return out;
}
