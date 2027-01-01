import * as THREE from "three/webgpu";
import { CIRCUMFERENCE, RADIUS, deltaS, tangentAt, toWorld, upAt, wrapS } from "../ring/geometry";
import { RING_WALL, pylonAt } from "../ring/RingWall";
import { nearbyBuildings } from "../ring/layout";
import { BATTERY, MODES, QUAD, RATES, RIM, type FlightMode } from "./config";

// The quad's flight model. A rigid body in world space under the ring's spin gravity (9.81
// m/s^2 outward from the axis): four motors summed into one thrust along the body's up axis
// with motor lag, a flight controller that tracks body rates (acro) or an attitude (angle) or
// velocities (cine), quadratic drag per body axis, and collisions with the floor, the ring's
// own hull, wall and window posts, and every building box. Past the window it is open space: it may
// fly right round the ring's outside. Body frame as three.js: x right, y up (thrust), z back; the
// camera looks down -z.

export type Sticks = { thr: number; yaw: number; pitch: number; roll: number };

const G = 9.81;
const Tmax = QUAD.mass * G * QUAD.twr;
const rad = THREE.MathUtils.degToRad;

/** Betaflight actual rates: deg/s for a stick in -1..1 */
export function rate(x: number, r: { center: number; max: number; expo: number }) {
  const a = Math.abs(x);
  const expof = a * (Math.pow(x, 5) * r.expo + x * (1 - r.expo));
  return x * r.center + Math.max(0, r.max - r.center) * expof;
}

const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _m = new THREE.Matrix4();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

type Push = (ns: number, nz: number, nh: number, depth: number) => void;
export type Contact = { crash: boolean; speed: number } | null;

export class Quad {
  readonly p = new THREE.Vector3();
  readonly v = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  /** body rates (rad/s) */
  readonly w = new THREE.Vector3();
  thrust = 0;
  throttle = 0;
  armed = false;
  mode: FlightMode = "cine";
  grounded = true;
  /** battery: mAh used and the pack voltage under load */
  used = 0;
  volts = BATTERY.cells * 4.2;
  amps = 0;
  /** ring coordinates, updated each step */
  s = 0;
  z = 0;
  h = 0;

  /** put it down at (s, z, h) facing `yaw` (0 = along +s, toward +z at pi/2), disarmed */
  place(s: number, z: number, h: number, yaw: number) {
    toWorld(s, z, h + QUAD.skid, this.p);
    this.v.set(0, 0, 0);
    this.w.set(0, 0, 0);
    this.q.copy(this.level(s, yaw));
    this.thrust = 0;
    this.throttle = 0;
    this.armed = false;
    this.grounded = true;
    this.used = 0;
    this.s = s;
    this.z = z;
    this.h = h + QUAD.skid;
  }

  /** an upright orientation at `s` with the nose along heading `yaw` */
  private level(s: number, yaw: number, out = new THREE.Quaternion()) {
    const up = upAt(s, _a);
    const fwd = tangentAt(s, _b).multiplyScalar(Math.cos(yaw)).addScaledVector(Z, Math.sin(yaw)).normalize();
    const right = _c.crossVectors(fwd, up).normalize();
    // body: x right, y up, z back
    _m.makeBasis(right, up, fwd.clone().negate());
    return out.setFromRotationMatrix(_m);
  }

  /** heading on the floor (radians, as `place` takes it) */
  heading() {
    const up = upAt(this.s, _a);
    const f = _b.set(0, 0, -1).applyQuaternion(this.q);
    f.addScaledVector(up, -f.dot(up));
    const t = tangentAt(this.s, _c);
    return Math.atan2(f.z, f.dot(t));
  }

  /** step the model by dt (call with the fixed step); returns a contact if it hit something */
  step(dt: number, st: Sticks): Contact {
    const up = upAt(this.s, _a).clone();
    const g = up.clone().multiplyScalar(-G);

    // ---- the flight controller ----
    const wCmd = new THREE.Vector3();
    let thrCmd = st.thr;
    if (this.mode === "acro") {
      wCmd.set(-rad(rate(st.pitch, RATES.pitch)), -rad(rate(st.yaw, RATES.yaw)), -rad(rate(st.roll, RATES.roll)));
    } else {
      // a target attitude: level about the local up, nose on the current heading, then tilted
      let tiltP: number;
      let tiltR: number;
      let yawRate: number;
      if (this.mode === "angle") {
        tiltP = st.pitch * rad(MODES.angle.maxTilt);
        tiltR = st.roll * rad(MODES.angle.maxTilt);
        yawRate = rad(rate(st.yaw, RATES.yaw));
      } else {
        // cine: sticks ask for a velocity in the heading frame and a climb rate
        const C = MODES.cine;
        const hd = this.heading();
        const t = tangentAt(this.s, _b).clone();
        const fwd = t.clone().multiplyScalar(Math.cos(hd)).addScaledVector(Z, Math.sin(hd)).normalize();
        const right = fwd.clone().cross(up).normalize();
        const vf = this.v.dot(fwd);
        const vr = this.v.dot(right);
        const max = rad(C.maxTilt);
        tiltP = THREE.MathUtils.clamp((st.pitch * C.speed - vf) * C.velGain, -1, 1) * max;
        tiltR = THREE.MathUtils.clamp((st.roll * C.speed - vr) * C.velGain, -1, 1) * max;
        yawRate = rad(st.yaw * C.yaw);
        const climb = (st.thr * 2 - 1) * C.climb;
        const vUp = this.v.dot(up);
        const tilt = Math.min(Math.hypot(tiltP, tiltR), max);
        const want = (QUAD.mass * (G + (climb - vUp) * C.climbGain)) / Math.max(0.5, Math.cos(tilt));
        thrCmd = Math.pow(THREE.MathUtils.clamp(want / Tmax, 0, 1), 1 / QUAD.curve);
      }
      const target = this.level(this.s, this.heading(), new THREE.Quaternion());
      target.multiply(_q.setFromAxisAngle(X, -tiltP)).multiply(_q.setFromAxisAngle(Z, -tiltR));
      // body-frame error -> rates (P on the rotation vector), plus the yaw rate on top
      _qi.copy(this.q).invert().multiply(target);
      if (_qi.w < 0) _qi.set(-_qi.x, -_qi.y, -_qi.z, -_qi.w);
      const ang = 2 * Math.acos(Math.min(1, _qi.w));
      const sn = Math.sqrt(Math.max(1e-9, 1 - _qi.w * _qi.w));
      wCmd.set(_qi.x / sn, _qi.y / sn, _qi.z / sn).multiplyScalar(ang * MODES.angle.gain);
      // yaw about the local up, expressed in the body frame
      const upB = up.clone().applyQuaternion(_qi.copy(this.q).invert());
      wCmd.addScaledVector(upB, -yawRate);
      const lim = rad(560);
      if (wCmd.length() > lim) wCmd.setLength(lim);
    }

    if (!this.armed) {
      thrCmd = 0;
      wCmd.set(0, 0, 0);
    } else {
      thrCmd = Math.max(QUAD.idle, thrCmd);
    }
    this.throttle = thrCmd;

    // ---- motors and rates ----
    const tWant = Tmax * Math.pow(thrCmd, QUAD.curve) * (this.armed ? 1 : 0);
    this.thrust += (tWant - this.thrust) * (1 - Math.exp(-dt / QUAD.motorLag));
    if (this.armed || !this.grounded) this.w.lerp(wCmd, 1 - Math.exp(-dt / QUAD.rateLag));
    // integrate the attitude: q' = q * exp(w dt / 2), body rates
    const wl = this.w.length();
    if (wl > 1e-6) {
      _q.setFromAxisAngle(_b.copy(this.w).divideScalar(wl), wl * dt);
      this.q.multiply(_q).normalize();
    }

    // ---- forces ----
    const bodyUp = _b.copy(Y).applyQuaternion(this.q);
    const acc = g.clone().addScaledVector(bodyUp, this.thrust / QUAD.mass);
    // drag in the body frame
    const vb = this.v.clone().applyQuaternion(_qi.copy(this.q).invert());
    const D = QUAD.drag;
    const fb = new THREE.Vector3(-D[0] * vb.x * Math.abs(vb.x), -D[1] * vb.y * Math.abs(vb.y), -D[2] * vb.z * Math.abs(vb.z));
    fb.applyQuaternion(this.q).addScaledVector(this.v, -QUAD.dragLin);
    acc.addScaledVector(fb, 1 / QUAD.mass);
    this.v.addScaledVector(acc, dt);
    this.p.addScaledVector(this.v, dt);

    // ---- battery ----
    const load = this.thrust / Tmax;
    const B = BATTERY;
    this.amps = this.armed ? B.idleA + B.fullA * Math.pow(load, B.curve) : 0.2;
    this.used += (this.amps * dt) / 3.6;
    const cell = 4.2 - 0.95 * Math.min(1, this.used / B.capacity) - 0.15 * Math.max(0, this.used / B.capacity - 0.85);
    this.volts = B.cells * cell - B.sag * this.amps;

    return this.collide();
  }

  /** down on the floor: a gentle touch is a landing, anything else a crash */
  private land(u: THREE.Vector3, push: Push, res: { hit: Contact }) {
    const vn = -this.v.dot(u);
    push(0, 0, 1, QUAD.skid - this.h);
    this.h = QUAD.skid;
    const upright = new THREE.Vector3(0, 1, 0).applyQuaternion(this.q).dot(u);
    if (vn < QUAD.crashSpeed && upright > 0.6) {
      this.grounded = true;
      if (res.hit && !res.hit.crash) res.hit = null; // a landing, not a hit
    } else if (res.hit) {
      res.hit.crash = true;
    }
  }

  /** the ring's tall wall, the rail along its window, and the posts standing out from it */
  private rims(push: Push, R: number) {
    for (const b of [RIM.wall, RIM.rail]) {
      const out = [this.z - b.z[0] + R, b.z[1] + R - this.z, b.h[1] + R - this.h];
      if (Math.min(...out) <= 0 || this.h < b.h[0]) continue;
      const k = out.indexOf(Math.min(...out));
      push(0, k === 0 ? -1 : k === 1 ? 1 : 0, k === 2 ? 1 : 0, out[k]);
    }
    if (this.z > RIM.blade.from[0] + 1 || this.z < RIM.pylon.to[0] - 2 || this.h < 0) return;
    const len = CIRCUMFERENCE / RING_WALL.modules;
    const i = Math.round(this.s / len);
    const p = pylonAt(i) ? RIM.pylon : RIM.blade;
    // the nearest place on the post's line, in (along, z, h)
    const [dz, dh] = [p.to[0] - p.from[0], p.to[1] - p.from[1]];
    const k = THREE.MathUtils.clamp(((this.z - p.from[0]) * dz + (this.h - p.from[1]) * dh) / (dz * dz + dh * dh), 0, 1);
    const n = [deltaS(i * len, this.s), this.z - p.from[0] - dz * k, this.h - p.from[1] - dh * k];
    const d = Math.hypot(...n);
    if (d < p.r + R && d > 1e-4) push(n[0] / d, n[1] / d, n[2] / d, p.r + R - d);
  }

  /** ring coordinates from the world position, then pushes out of everything it touches */
  private collide(): Contact {
    const r = Math.hypot(this.p.x, this.p.y);
    this.s = wrapS(Math.atan2(this.p.x, -this.p.y) * RADIUS);
    this.h = RADIUS - r;
    this.z = this.p.z;
    const R = QUAD.radius;
    const res: { hit: Contact } = { hit: null };
    const t = tangentAt(this.s, new THREE.Vector3());
    const u = upAt(this.s, new THREE.Vector3());

    // push along a ring-frame normal (ns, nz, nh) by depth; returns the impact speed
    const push: Push = (ns, nz, nh, depth) => {
      const n = new THREE.Vector3().addScaledVector(t, ns).addScaledVector(Z, nz).addScaledVector(u, nh).normalize();
      this.p.addScaledVector(n, depth);
      const vn = this.v.dot(n);
      if (vn < 0) {
        this.v.addScaledVector(n, -vn * 1.25); // a little bounce
        // scrape: lose some speed along the surface
        this.v.multiplyScalar(0.85);
        const crash = -vn > QUAD.crashSpeed;
        if (!res.hit || crash) res.hit = { crash, speed: -vn };
      }
    };

    // the floor (skids) and the ceiling
    this.grounded = false;
    const over = this.z > RIM.hull.z[0] && this.z < RIM.hull.z[1];
    if (this.h < QUAD.skid && over) {
      // on it from above, or at the hull from outside: whichever face is nearest
      const side = this.z - RIM.hull.z[0] + R;
      const far = RIM.hull.z[1] + R - this.z;
      const under = this.h - RIM.hull.h[0] + R;
      const top = QUAD.skid - this.h;
      if (under <= 0) {
        // clear below it
      } else if (top <= Math.min(side, far, under)) this.land(u, push, res);
      else if (under < Math.min(side, far)) push(0, 0, -1, under);
      else if (side < far) push(0, -1, 0, side);
      else push(0, 1, 0, far);
    }
    if (this.h > QUAD.ceiling) push(0, 0, -1, this.h - QUAD.ceiling);
    this.rims(push, R);
    // the end of its range, out in space: held there, no harm done
    const hold = (n: THREE.Vector3, depth: number) => {
      if (depth <= 0) return;
      this.p.addScaledVector(n, depth);
      this.v.addScaledVector(n, Math.max(0, -this.v.dot(n)));
    };
    hold(Z, -QUAD.out - this.z);
    hold(Z.clone().negate(), this.z - QUAD.out);
    hold(u, -QUAD.below - this.h);

    // buildings: boxes from the floor up to h (landing on a roof is allowed)
    for (const bl of this.h < -1 ? [] : nearbyBuildings(this.s)) {
      if (this.h - R > bl.h) continue;
      const ds = deltaS(bl.s, this.s);
      const dz = this.z - bl.z;
      const hx = bl.ls / 2 + R;
      const hz = bl.lz / 2 + R;
      if (Math.abs(ds) >= hx || Math.abs(dz) >= hz) continue;
      const px = hx - Math.abs(ds);
      const pz = hz - Math.abs(dz);
      const ph = bl.h + R - this.h;
      if (ph < px && ph < pz) {
        // on top: like the floor, a gentle touch is a landing
        const vn = -this.v.dot(u);
        push(0, 0, 1, ph);
        const upright = new THREE.Vector3(0, 1, 0).applyQuaternion(this.q).dot(u);
        if (vn < QUAD.crashSpeed && upright > 0.6) {
          this.grounded = true;
          if (res.hit && !res.hit.crash) res.hit = null;
        }
      } else if (px < pz) push(Math.sign(ds || 1), 0, 0, px);
      else push(0, Math.sign(dz || 1), 0, pz);
    }

    // resting on skids: no sliding, settle upright when the motors aren't lifting it
    if (this.grounded && this.thrust < QUAD.mass * G * 0.9) {
      this.v.multiplyScalar(0.6);
      this.w.multiplyScalar(0.5);
      const lvl = this.level(this.s, this.heading(), new THREE.Quaternion());
      this.q.slerp(lvl, 0.15);
    }
    return res.hit;
  }
}
