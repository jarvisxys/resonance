import type * as THREE from "three/webgpu";
import { HALF_WIDTH, WINDOW_EDGE, deltaS, wrapS } from "../ring/geometry";
import { nearbyBuildings } from "../ring/layout";
import { makeDrive, pushEvent } from "../bot/drive";
import { BODY_R, REST, WheelBody, type Collider, type Ground } from "../bot/wheel";
import { input, view } from "../input";
import { collideLine, groundAt } from "../maglev/decks";
import { collidePortal, portalGround } from "../portal/ground";
import { collideHand, handGround } from "../assembly/hand/ground";

// The world's Probe: a self-balancing wheel body (bot/wheel.ts) on the unrolled ring, with
// 2D box collisions against the buildings and the street edges, and raised ground: the Loop
// line's platforms and train floors (maglev/decks.ts), the portal tower's landing, ramp and steps
// (portal/ground.ts), the giant hand's boarding deck (assembly/hand/ground.ts).

export { REST };
export const PROBE_RADIUS = BODY_R;

/** What the Probe's body and face react to (see bot/drive.ts). */
export const probeDrive = makeDrive();
/** her model's root in the scene (set by probe/Probe.tsx), for things that draw her, such as
 *  her outline on the Foundry's big screen as she drives through it (foundry/pass.ts) */
export const probeView: { root: THREE.Object3D | null } = { root: null };
export const probe = new WheelBody((e) => pushEvent(probeDrive, e));

// Dev-only handle for automated checks (scripts/look.mjs, collision tests).
if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
  Object.assign(window, { __probe: probe, __probeDrive: probeDrive });
}

const collide: Collider = (b) => {
  const r = PROBE_RADIUS;
  let nx = 0;
  let nz = 0;
  b.s = wrapS(b.s);
  if (b.z > HALF_WIDTH - 1 - r) {
    b.z = HALF_WIDTH - 1 - r;
    nz -= 1;
  } else if (b.z < WINDOW_EDGE + 0.6 + r) {
    b.z = WINDOW_EDGE + 0.6 + r;
    nz += 1;
  }
  for (const bl of nearbyBuildings(b.s)) {
    if (b.h - r > bl.h) continue;
    const ds = deltaS(bl.s, b.s);
    const dz = b.z - bl.z;
    const hx = bl.ls / 2 + r;
    const hz = bl.lz / 2 + r;
    if (Math.abs(ds) >= hx || Math.abs(dz) >= hz) continue;
    const px = hx - Math.abs(ds);
    const pz = hz - Math.abs(dz);
    if (px < pz) {
      const sgn = Math.sign(ds || 1);
      b.s = wrapS(b.s + sgn * px);
      nx += sgn;
    } else {
      const sgn = Math.sign(dz || 1);
      b.z += sgn * pz;
      nz += sgn;
    }
  }
  // up (or down) at a Loop line platform or inside a train (maglev/decks.ts)
  const line = collideLine(b);
  if (line) {
    nx += line.nx;
    nz += line.nz;
  }
  // the portal tower's walls, and steps that need a hop (portal/ground.ts)
  const portal = collidePortal(b);
  if (portal) {
    nx += portal.nx;
    nz += portal.nz;
  }
  // the giant hand's rail, console and letters (assembly/hand/ground.ts)
  const hand = collideHand(b);
  if (hand) {
    nx += hand.nx;
    nz += hand.nz;
  }
  if (!nx && !nz) return null;
  const l = Math.hypot(nx, nz);
  return { nx: nx / l, nz: nz / l };
};

/** everything that raises the ground under her */
export const groundAll: Ground = (b) => Math.max(groundAt(b), portalGround(b), handGround(b));

export function stepProbe(dt: number) {
  probe.step(
    dt,
    { moveX: input.moveX, moveY: input.moveY, boost: input.boost, hop: input.hopQueued, camYaw: view.yaw },
    collide,
    groundAll,
  );
  input.hopQueued = false;
}
