import * as THREE from "three/webgpu";
import type { Collider, WheelBody } from "../bot/wheel";
import { posts } from "../../content/posts";
import type { Tier } from "../store";
import { Atmosphere } from "./atmosphere";
import { Banks } from "./banks";
import { SOCIAL, TUNNEL, screensOn } from "./config";
import { Displays, slots, type Slot } from "./displays";
import { Floor } from "./floor";
import { Gate } from "./gate";
import { Screens } from "./screens";
import { Sky } from "./sky";
import { Tunnel } from "./tunnel";

// Everything in the social world but Lyra, built once (the tier at start sets how fine): the wet
// floor, the tunnel, the portal home, the six displays, the sky with its sign (and towers, when
// they are on), the two big screens (when they are on), the banks of cloud and the mist round
// them, the air.
// Also where she may drive (collisions) and where the camera may go.

const R_BOT = 0.42;

/** a box standing on the floor: centre (x, z), half sizes along its own axes, turned by yaw, height */
type Box = { x: number; z: number; c: number; s: number; hx: number; hz: number; h: number };

const box = (x: number, z: number, yaw: number, w: number, d: number, h: number): Box => ({ x, z, c: Math.cos(yaw), s: Math.sin(yaw), hx: w / 2, hz: d / 2, h });

export class Plaza {
  readonly group = new THREE.Group();
  readonly floor: Floor;
  readonly tunnel: Tunnel;
  readonly gate: Gate;
  readonly displays: Displays;
  readonly sky: Sky;
  readonly air: Atmosphere;
  readonly screens: Screens | null;
  readonly banks: Banks;
  readonly slots: Slot[] = slots();
  private boxes: Box[] = [];

  constructor(tier: Tier) {
    const layers = TUNNEL.layers[tier];
    this.tunnel = new Tunnel(layers, { refract: tier !== "low" });
    this.gate = new Gate(layers, tier === "low");
    this.displays = new Displays(posts);
    this.sky = new Sky();
    this.floor = new Floor({
      resolution: tier === "high" ? 0.5 : tier === "medium" ? 0.35 : 0.25,
      spills: this.displays.spills,
    });
    this.air = new Atmosphere(this.displays.spills, this.floor.gateGlow, {
      mist: tier === "low" ? 18 : SOCIAL.mist.n,
      drops: tier === "high" ? 1400 : tier === "medium" ? 900 : 450,
    });
    this.screens = screensOn() ? new Screens() : null;
    this.banks = new Banks(this.screens?.lights ?? [], tier, tier === "low" ? 10 : tier === "medium" ? 28 : SOCIAL.drift.n);
    this.group.add(this.floor.mesh, this.floor.target, this.tunnel.group, this.gate.group, this.displays.group, this.sky.group, this.air.group, this.banks.group);
    if (this.screens) this.group.add(this.screens.group);

    // what stands on the floor: the plinths (with their glass), the sign's legs, the portal's frame
    const D = SOCIAL.display;
    for (const s of this.slots) this.boxes.push(box(s.x, s.z, s.yaw, D.plinth.w, D.plinth.d, D.plinth.h + 0.05 + D.h));
    const [sw] = SOCIAL.sign.slab;
    for (const x of [-sw * 0.32, sw * 0.32]) this.boxes.push(box(x, SOCIAL.sign.z, 0, 0.5, 0.4, SOCIAL.sign.y));
    const G = SOCIAL.gate;
    this.boxes.push(box(G.x, G.z, 0, (G.r + 0.7) * 2, 0.7, G.y + G.r + 0.5));
  }

  /** Lyra against everything standing, the portal's dais and the plaza's edge */
  readonly collide: Collider = (b: WheelBody) => {
    let nx = 0;
    let nz = 0;
    for (const o of this.boxes) {
      if (b.h - R_BOT > o.h) continue;
      // into the box's frame (its x along (c, -s), z along (s, c): three's yaw)
      const dx = b.s - o.x;
      const dz = b.z - o.z;
      const lx = dx * o.c - dz * o.s;
      const lz = dx * o.s + dz * o.c;
      const hx = o.hx + R_BOT;
      const hz = o.hz + R_BOT;
      if (Math.abs(lx) >= hx || Math.abs(lz) >= hz) continue;
      const px = hx - Math.abs(lx);
      const pz = hz - Math.abs(lz);
      let ex = 0;
      let ez = 0;
      if (px < pz) ex = Math.sign(lx || 1) * px;
      else ez = Math.sign(lz || 1) * pz;
      // back to the world
      const wx = ex * o.c + ez * o.s;
      const wz = -ex * o.s + ez * o.c;
      b.s += wx;
      b.z += wz;
      const l = Math.hypot(wx, wz) || 1;
      nx += wx / l;
      nz += wz / l;
    }
    // the dais round the portal's foot
    const G = SOCIAL.gate;
    const rd = G.r + 1.6 + R_BOT;
    const ddx = b.s - G.x;
    const ddz = b.z - G.z;
    const dd = Math.hypot(ddx, ddz);
    if (dd < rd && b.h - R_BOT < 0.25) {
      const k = (rd - dd) / Math.max(dd, 1e-3);
      b.s += ddx * k;
      b.z += ddz * k;
      nx += ddx / Math.max(dd, 1e-3);
      nz += ddz / Math.max(dd, 1e-3);
    }
    // the plaza's edge
    const r = Math.hypot(b.s, b.z);
    const lim = SOCIAL.plaza.r;
    if (r > lim) {
      b.s *= lim / r;
      b.z *= lim / r;
      nx -= b.s / lim;
      nz -= b.z / lim;
    }
    if (!nx && !nz) return null;
    const l = Math.hypot(nx, nz);
    return { nx: nx / l, nz: nz / l };
  };

  /** whether the camera at (x, y, z) would be inside something */
  readonly blocked = (x: number, y: number, z: number) => {
    for (const o of this.boxes) {
      if (y > o.h + 0.15) continue;
      const dx = x - o.x;
      const dz = z - o.z;
      const lx = dx * o.c - dz * o.s;
      const lz = dx * o.s + dz * o.c;
      if (Math.abs(lx) < o.hx + 0.15 && Math.abs(lz) < o.hz + 0.15) return true;
    }
    const S = SOCIAL.sign;
    const [sw, sh, sd] = S.slab;
    if (Math.abs(x) < sw / 2 + 0.2 && Math.abs(y - S.y) < sh / 2 + 0.2 && Math.abs(z - S.z) < sd / 2 + 0.2) return true;
    return false;
  };

  update(now: number, dt: number, still: boolean) {
    this.tunnel.update(dt);
    this.floor.update(now);
    this.gate.update(now, dt, still);
    this.displays.update(now);
    this.sky.update(now);
    this.air.update(now);
    this.screens?.update(now);
    this.banks.update(now);
  }

  dispose() {
    this.tunnel.dispose();
    this.floor.dispose();
    this.gate.dispose();
    this.displays.dispose();
    this.sky.dispose();
    this.air.dispose();
    this.screens?.dispose();
    this.banks.dispose();
  }
}
