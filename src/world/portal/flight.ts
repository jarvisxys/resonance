import * as THREE from "three/webgpu";
import * as sfx from "../audio/sfx";
import { pushEvent, type HandPose } from "../bot/drive";
import { REST } from "../bot/wheel";
import { setVeil } from "../look/veil";
import { probeAway } from "../probe/away";
import { enterSocial } from "../social/state";
import { probe, probeDrive } from "../probe/physics";
import { deltaS, wrapS } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { useWorld } from "../store";
import { FLIGHT, PORTAL } from "./config";
import type { PortalFx } from "./fx/effects";
import { surface } from "./ground";
import { usePortal } from "./state";

// Lyra's flight into the open portal (timings and places: FLIGHT in config.ts). At the gate F:
//   spool    her repulsors cough and catch as she turns to the gate, settling on her springs
//   rise     she lifts off, blowing the mist flat across the landing, and climbs in an arc to hang
//            before the portal, swaying a little, its light on her
//   hover    she leans in, sweeps her arms back so the jets fire behind her, and they flare
//   dash     she shoots at the face; it dents as she nears and she goes through it like a skin of
//            light: a flash, a ring of ripples running out from the hole, sparks and a breath of
//            mist thrown back, the whump of the air going with her
//   follow   the camera chases her to the face and stops a hand's width short, looking down the
//            throat as it pulls: its flow races, the core swells, and it whites out into its light
//   away     through it: the social world (social/) draws instead of the city, flies her down its
//            tunnel and round its plaza, and calls her back out when she dives into its portal
//   hold     in the light, when the social world is not ready: straight back out
//   out      the portal throws her back out, home: she brakes on her palms, drops onto the
//            landing on her jets, and the camera hands back
// The cinematic owns the camera and Lyra (probe/away.ts) all the way; Esc skips to the next part.
// Her lights stay on throughout (switching a light off recompiles every lit material): inside the
// portal she waits just behind its face, which covers everything behind it.

const S0 = districtCenter(PORTAL.district) + PORTAL.ds;
const Z0 = PORTAL.z;
const G = PORTAL.gate;
/** her middle above her origin */
const MID = 0.36;
/** the throat, down the middle (model frame): where the camera looks once it is chasing */
const DEEP = new THREE.Vector3(0, G.h, -G.y + 8);
const GATE = new THREE.Vector3(0, G.h, -G.y);

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x: number) => {
  x = clamp01(x);
  return x * x * (3 - 2 * x);
};
const ease5 = (x: number) => {
  x = clamp01(x);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const v3 = (a: readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);

/** a cubic Bézier and its derivative (per unit of u) */
function bezier(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, u: number, out: THREE.Vector3) {
  const m = 1 - u;
  return out
    .copy(a)
    .multiplyScalar(m * m * m)
    .addScaledVector(b, 3 * m * m * u)
    .addScaledVector(c, 3 * m * u * u)
    .addScaledVector(d, u * u * u);
}
function bezierD(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, u: number, out: THREE.Vector3) {
  const m = 1 - u;
  return out
    .copy(b)
    .sub(a)
    .multiplyScalar(3 * m * m)
    .addScaledVector(c.clone().sub(b), 6 * m * u)
    .addScaledVector(d.clone().sub(c), 3 * u * u);
}

export type Pose2 = readonly [HandPose, HandPose];
/** her hands (bot frame: x forward, y up, z to her right; [her right hand, her left]): at rest; down
 *  and out with the palms down (hovering, climbing); swept back with the palms behind her (flying);
 *  forward with the palms ahead and down (braking) */
export const POSE = {
  rest: [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ],
  lift: [
    { x: -0.02, y: -0.12, z: 0.06, rz: -1.35 },
    { x: -0.02, y: -0.12, z: -0.06, rz: 1.35 },
  ],
  fly: [
    { x: -0.13, y: -0.03, z: 0.035, ry: Math.PI / 2, rz: -0.25 },
    { x: -0.13, y: -0.03, z: -0.035, ry: -Math.PI / 2, rz: 0.25 },
  ],
  brake: [
    { x: 0.08, y: -0.07, z: 0.07, ry: -Math.PI / 2, rz: -0.64 },
    { x: 0.08, y: -0.07, z: -0.07, ry: Math.PI / 2, rz: 0.64 },
  ],
} as const satisfies Record<string, Pose2>;

type Phase = "off" | "spool" | "rise" | "hover" | "dash" | "follow" | "away" | "hold" | "out" | "landed";

export class Flight {
  private phase: Phase = "off";
  /** seconds in the phase; since F */
  private t = 0;
  private all = 0;
  /** her start, the hover point, the Bézier's handles; where she is and how fast (model frame) */
  private S = new THREE.Vector3();
  private H = new THREE.Vector3();
  private B1 = new THREE.Vector3();
  private B2 = new THREE.Vector3();
  private P = new THREE.Vector3();
  private V = new THREE.Vector3();
  private Vp = new THREE.Vector3();
  /** the way out: from inside the face to the landing */
  private E = new THREE.Vector3();
  private O1 = new THREE.Vector3();
  private O2 = new THREE.Vector3();
  private L = new THREE.Vector3();
  private riseDur: number = FLIGHT.rise.dur;
  private yaw0 = 0;
  private yaw = 0;
  private lean = 0;
  private thrust = 0;
  private aim = 0;
  private entered = false;
  private thrown = false;
  private hands: [HandPose, HandPose] = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ];
  // the camera (model frame), where it was at F (world), the lens it had
  private cam = new THREE.Vector3();
  private look = new THREE.Vector3();
  private camAt = new THREE.Vector3();
  private lookAt = new THREE.Vector3();
  private liftEnd = new THREE.Vector3();
  private liftLook = new THREE.Vector3();
  private camFrom = new THREE.Vector3();
  private lookFrom = new THREE.Vector3();
  private fov = 60;
  private fov0 = 60;
  private shake = 0;
  private up = new THREE.Vector3();
  /** the portal's light: where it rests, how far it has slid up to the face (FLIGHT.light) */
  private lightRest = new THREE.Vector3();
  private lightK = 0;
  private jet: sfx.Jet | null = null;
  private acc = { wash: 0, spark: 0 };
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private tmp3 = new THREE.Vector3();
  private jetDir = new THREE.Vector3();
  private w = new THREE.Vector3();

  constructor(
    private fx: PortalFx,
    private still: boolean,
    /** she is back on the landing and the camera handed back */
    private onBack: () => void,
  ) {
    this.up.setFromMatrixColumn(fx.group.matrix, 1).normalize();
    this.lightRest.copy(fx.light.position);
  }

  get active() {
    return this.phase !== "off";
  }

  /** the flight's views, for the city's shader warm-up (look/warm.ts) */
  warmViews() {
    const at = (p: THREE.Vector3) => this.fx.toWorld(p.clone());
    const H = new THREE.Vector3(0, FLIGHT.at.y, -G.y - FLIGHT.at.max);
    const sh = FLIGHT.shots;
    return [
      { from: at(H.clone().add(v3(sh.chase.off))), to: at(DEEP), up: this.up.clone(), fov: sh.chase.fov },
      { from: at(v3(sh.out.from)), to: at(GATE), up: this.up.clone(), fov: sh.out.fov },
      { from: at(this.landing(new THREE.Vector3()).add(v3(sh.out.end))), to: at(this.landing(new THREE.Vector3()).add(new THREE.Vector3(0, 0.5, -3))), up: this.up.clone(), fov: sh.out.fov },
    ];
  }

  // ------------------------------------------------------------------ start and end

  start(camera: THREE.PerspectiveCamera) {
    const F = FLIGHT;
    this.go("spool");
    this.all = 0;
    this.entered = this.thrown = false;
    usePortal.setState({ flying: true, prompt: false });
    useWorld.getState().setMode("portal");
    probeAway.hold = true;
    probe.vs = probe.vz = probe.vh = probe.v = probe.vLat = probe.yawRate = 0;
    this.S.set(deltaS(S0, probe.s), probe.h, probe.z - Z0);
    this.P.copy(this.S);
    this.V.set(0, 0, 0);
    this.Vp.set(0, 0, 0);
    // the hover point: before the face, her own distance from it held to a range
    const before = Math.min(F.at.max, Math.max(F.at.min, -G.y - this.S.z));
    this.H.set(0, F.at.y, -G.y - before);
    // the climb: straight up off the floor first, then in level from before the portal
    this.B1.copy(this.S).add(this.tmp.set(0, 2.6, 0));
    this.B2.copy(this.H).add(this.tmp.set(0, -0.7, -2.0));
    const away = Math.hypot(this.S.x - this.H.x, this.S.z - this.H.z);
    this.riseDur = F.rise.dur + Math.max(0, away - F.rise.near) * F.rise.perM;
    this.yaw0 = this.yaw = probe.yaw;
    this.lean = this.thrust = this.aim = 0;
    probeDrive.pose.hands = this.hands;
    probeDrive.force = "focus";
    // the camera, from wherever it was
    this.fov0 = this.fov = camera.fov;
    this.camFrom.copy(camera.position);
    camera.getWorldDirection(this.tmp);
    this.lookFrom.copy(camera.position).addScaledVector(this.tmp, 10);
    this.liftCam(0, this.cam);
    this.jet = sfx.jet(this.fx.toWorld(this.mid(this.tmp), this.w));
  }

  /** Esc: on to the next part */
  skip() {
    switch (this.phase) {
      case "spool":
      case "rise":
      case "hover":
      case "dash":
        // straight to the camera at the face, the white-out starting
        if (!this.entered) this.enter(true);
        this.park();
        this.go("follow");
        this.t = FLIGHT.follow.dur - FLIGHT.follow.white;
        this.camAt.copy(this.stopPoint(this.tmp));
        break;
      case "follow":
      case "hold":
        this.goOut();
        break;
      case "out":
        this.touchdown();
        break;
    }
  }

  private end() {
    const fl = this.floor(this.P.x, this.P.z);
    probe.h = fl + REST;
    probe.ground = fl;
    probe.grounded = true;
    probe.pitch = probe.roll = probe.pitchRate = probe.rollRate = 0;
    probe.vh = probe.vs = probe.vz = probe.v = probe.vLat = probe.yawRate = 0;
    probeDrive.thrust = 0;
    probeDrive.thrustAim = 0;
    probeDrive.pose.hands = [null, null];
    probeDrive.force = null;
    probeAway.hold = false;
    this.calm();
    if (useWorld.getState().mode === "portal") useWorld.getState().setMode("pilot");
    usePortal.setState({ flying: false });
    this.phase = "off";
    this.onBack();
  }

  /** everything the flight lit or ran, back to rest */
  private calm() {
    const vx = this.fx.vortex;
    vx.rush.value = 0;
    vx.near.value.z = 0;
    this.lightK = 0;
    this.fx.light.position.copy(this.lightRest);
    setVeil(0);
    this.jet?.stop();
    this.jet = null;
  }

  dispose() {
    if (this.phase === "off") return;
    probeDrive.thrust = 0;
    probeDrive.thrustAim = 0;
    probeDrive.pose.hands = [null, null];
    probeDrive.force = null;
    probeAway.hold = false;
    this.calm();
    this.phase = "off";
  }

  private go(phase: Phase) {
    this.phase = phase;
    this.t = 0;
  }

  // ------------------------------------------------------------------ the frame

  frame(dt: number, camera: THREE.PerspectiveCamera) {
    if (this.phase === "off" || this.phase === "away") return;
    dt = Math.min(dt, 0.05);
    this.t += dt;
    this.all += dt;
    this.Vp.copy(this.V);
    this.fx.vortex.hitAge.value += dt;
    switch (this.phase) {
      case "spool":
        this.spool();
        break;
      case "rise":
        this.rise();
        break;
      case "hover":
        this.hover();
        break;
      case "dash":
        this.dash();
        break;
      case "follow":
        this.follow();
        break;
      case "hold":
        this.hold();
        break;
      case "out":
        this.out();
        break;
      case "landed":
        this.landed();
        break;
    }
    if ((this.phase as Phase) === "off") return; // it ended this frame
    this.slideLight(dt);
    this.dent(dt);
    this.wash(dt);
    this.drive(dt);
    this.shoot(dt, camera);
  }

  private spool() {
    const F = FLIGHT;
    const u = this.t / F.spool;
    this.yaw = this.yaw0 + wrapPi(this.faceGate(this.S) - this.yaw0) * ease(u / 0.75);
    this.blend(POSE.rest, POSE.lift, ease(u / 0.8));
    // the jets cough and catch
    this.thrust = 0.55 * ease(u) * (0.78 + 0.22 * Math.sin(this.all * 53) * Math.sin(this.all * 17.3));
    this.aim = 0;
    this.P.copy(this.S);
    this.P.y -= 0.025 * ease(u); // down on her springs as they bite
    this.V.set(0, 0, 0);
    if (u >= 1) {
      this.go("rise");
      this.liftOff();
    }
  }

  private rise() {
    const u = this.t / this.riseDur;
    const k = ease5(u);
    bezier(this.S, this.B1, this.B2, this.H, k, this.P);
    const dk = (30 * u * u * (1 - u) * (1 - u)) / this.riseDur;
    bezierD(this.S, this.B1, this.B2, this.H, k, this.V).multiplyScalar(dk);
    this.P.y += this.bob() * ease(u * 3);
    this.yaw = this.faceGate(this.P);
    // leaning into the way she goes, a slow sway
    const fwd = this.tmp.set(Math.cos(this.yaw), 0, Math.sin(this.yaw));
    this.lean = Math.max(-0.25, Math.min(0.35, this.V.dot(fwd) * 0.06));
    this.thrust = 1.05 - 0.2 * ease((u - 0.3) / 0.6);
    this.blend(POSE.lift, POSE.lift, 1);
    this.aim = 0;
    if (u >= 1) this.go("hover");
  }

  private hover() {
    const F = FLIGHT;
    const u = this.t / F.hover;
    this.P.copy(this.H);
    this.P.y += this.bob();
    this.V.set(0, 0, 0);
    this.yaw = Math.PI / 2;
    this.lean = F.lean.fly * ease(u / 0.8);
    this.blend(POSE.lift, POSE.fly, ease(u / 0.85));
    this.aim = ease((u - 0.15) / 0.7);
    // gathering herself: the jets flare
    this.thrust = 0.85 + 0.45 * ease((u - 0.7) / 0.3);
    if (u >= 1) {
      this.go("dash");
      sfx.whoosh(this.fx.toWorld(this.mid(this.tmp), this.w), false, 0.45);
      this.shake = Math.max(this.shake, 0.12);
    }
  }

  private dash() {
    const F = FLIGHT;
    const t = this.t;
    this.P.set(this.H.x, this.H.y + this.bob(), this.H.z + 0.5 * F.dash.accel * t * t);
    this.V.set(0, 0, F.dash.accel * t);
    this.yaw = Math.PI / 2;
    this.lean = F.lean.fly + (F.lean.dash - F.lean.fly) * ease(t / 0.3);
    this.blend(POSE.fly, POSE.fly, 1);
    this.aim = 1;
    this.thrust = 1.3;
    if (!this.entered && this.front() >= -G.y) this.enter();
    if (this.P.z >= -G.y + F.dash.past) {
      this.park();
      this.go("follow");
      this.camAt.copy(this.cam);
      sfx.riser(this.fx.toWorld(GATE, this.w), F.follow.dur, 0.55);
    }
  }

  private follow() {
    const F = FLIGHT.follow;
    const u = this.t / F.dur;
    this.fx.vortex.rush.value = ease(u * 1.15);
    setVeil(ease((this.t - (F.dur - F.white)) / F.white), FLIGHT.white);
    this.thrust = 0;
    if (u >= 1) {
      // through: the social world takes over (social/), and throws her back out of here when she
      // comes home; if it is not ready, the old white hold before she comes straight back out
      setVeil(1, FLIGHT.white);
      if (enterSocial(() => this.goOut())) this.go("away");
      else this.go("hold");
    }
  }

  private hold() {
    setVeil(1, FLIGHT.white);
    if (this.t >= FLIGHT.hold) this.goOut();
  }

  // ------------------------------------------------------------------ out

  private goOut() {
    const F = FLIGHT;
    this.go("out");
    this.entered = true;
    this.thrown = false;
    this.landing(this.L);
    const { x: lx, y: ly, z: lz } = this.L;
    this.E.set(0, F.at.y, -G.y + 1.0);
    this.O1.set(lx * 0.3, F.at.y + 0.5, lz - 1.0);
    this.O2.set(lx, ly + 2.5, lz - 0.35);
    this.P.copy(this.E);
    this.yaw = -Math.PI / 2;
    this.fx.vortex.rush.value = 1;
    this.cam.copy(v3(FLIGHT.shots.out.from));
    this.look.copy(GATE);
    setVeil(1, F.white);
  }

  private out() {
    const F = FLIGHT;
    const tau = clamp01(this.t / F.out.dur);
    const u = 1 - (1 - tau) ** 1.7;
    bezier(this.E, this.O1, this.O2, this.L, u, this.P);
    const du = (1.7 * (1 - tau) ** 0.7) / F.out.dur;
    bezierD(this.E, this.O1, this.O2, this.L, u, this.V).multiplyScalar(du);
    this.yaw = -Math.PI / 2;
    // thrown out leaning back, braking on her palms, then down on her jets
    this.lean = F.lean.brake * ease(tau / 0.12) * (1 - ease((tau - 0.5) / 0.4));
    if (tau < 0.45) this.blend(POSE.brake, POSE.brake, 1);
    else this.blend(POSE.brake, POSE.lift, ease((tau - 0.45) / 0.3));
    this.aim = 1 - ease((tau - 0.4) / 0.35);
    this.thrust = 1.2 - 0.4 * ease((tau - 0.3) / 0.4);
    this.fx.vortex.rush.value = Math.max(0, 1 - this.t / 0.4);
    setVeil(1 - ease(this.t / F.out.clear), F.white);
    if (!this.thrown && this.t >= 0.06) this.throwOut();
    if (tau >= 1) this.touchdown();
  }

  private touchdown() {
    const fl = this.floor(this.L.x, this.L.z);
    this.P.copy(this.L);
    this.V.set(0, 0, 0);
    this.lean = 0;
    setVeil(0);
    this.fx.vortex.rush.value = 0;
    if (!this.thrown) this.throwOut();
    this.go("landed");
    pushEvent(probeDrive, "land");
    // the dust and mist pushed out from under her
    for (let i = 0; i < 22; i++) {
      const a = rnd(0, Math.PI * 2);
      const o = this.tmp.set(this.P.x + Math.cos(a) * 0.3, fl + 0.12, this.P.z + Math.sin(a) * 0.3);
      const v = this.tmp2.set(Math.cos(a), 0, Math.sin(a)).multiplyScalar(rnd(3, 6.5));
      this.fx.mist.spawn(o, v, [rnd(0.5, 0.9), rnd(1.8, 3)], rnd(1.4, 2.4), 0);
    }
    sfx.thud(this.fx.toWorld(this.P, this.w), 0.7);
    this.shake = Math.max(this.shake, 0.1);
  }

  private landed() {
    const F = FLIGHT.out;
    const u = this.t / F.cut;
    this.P.copy(this.L);
    this.P.y -= 0.03 * Math.sin(Math.min(1, this.t / 0.35) * Math.PI); // the landing in her springs
    this.V.set(0, 0, 0);
    this.lean = 0;
    this.thrust = 0.75 * (1 - ease(u));
    this.aim = 0;
    this.blend(POSE.lift, POSE.rest, ease(u));
    if (this.t >= F.cut + 0.35) this.end();
  }

  // ------------------------------------------------------------------ the portal's face

  /** through the face: a flash, a ring of ripples, sparks and mist thrown back, the whump */
  private enter(quiet = false) {
    this.entered = true;
    const fx = this.fx;
    const vx = fx.vortex;
    const gx = -this.P.x;
    const gy = this.P.y + MID - G.h;
    vx.hit.value.set(gx, gy, 1);
    vx.hitAge.value = 0;
    if (quiet) return;
    vx.burst.value = Math.max(vx.burst.value, 0.45);
    // sparks skating out across the face from the hole (fine: the camera is right behind her)
    const o = this.tmp.set(this.P.x, this.P.y + MID, -G.y - 0.1);
    for (let i = 0; i < 56; i++) {
      const a = rnd(0, Math.PI * 2);
      const v = this.tmp2.set(Math.cos(a), Math.sin(a), -rnd(0.05, 0.3)).normalize().multiplyScalar(rnd(3, 8));
      fx.sparks.spawn(o, v, { kind: "electric", life: rnd(0.3, 0.7), size: rnd(0.01, 0.022), drag: 1.2, floor: PORTAL.floor });
    }
    for (let i = 0; i < 16; i++) {
      const a = rnd(0, Math.PI * 2);
      const v = this.tmp2.set(Math.cos(a) * rnd(1, 3), Math.sin(a) * rnd(1, 3), -rnd(3, 7));
      fx.mist.spawn(o, v, [rnd(0.8, 1.4), rnd(3, 5)], rnd(0.8, 1.3), 1);
    }
    const p = fx.toWorld(o, this.w);
    sfx.whoosh(p, true, 1);
    sfx.crackle(p, 0.45, 0.6);
    this.shake = Math.max(this.shake, 0.3);
  }

  /** the portal throwing her back out: a flash, its face swelling, ripples from where she came */
  private throwOut() {
    this.thrown = true;
    const fx = this.fx;
    const vx = fx.vortex;
    vx.burst.value = Math.max(vx.burst.value, 0.6);
    vx.hit.value.set(-this.E.x, this.E.y + MID - G.h, 0.8);
    vx.hitAge.value = 0;
    const o = this.tmp.set(this.E.x, this.E.y + MID, -G.y - 0.2);
    for (let i = 0; i < 60; i++) {
      const a = rnd(0, Math.PI * 2);
      const v = this.tmp2.set(Math.cos(a) * 0.6, Math.sin(a) * 0.6, -1).normalize().multiplyScalar(rnd(4, 11));
      fx.sparks.spawn(o, v, { kind: "electric", life: rnd(0.4, 0.9), size: rnd(0.03, 0.06), drag: 0.9, floor: PORTAL.floor });
    }
    for (let i = 0; i < 18; i++) {
      const v = this.tmp2.set(rnd(-2.5, 2.5), rnd(-1.5, 2), -rnd(5, 10));
      fx.mist.spawn(o, v, [rnd(1, 1.8), rnd(4, 6.5)], rnd(0.9, 1.4), 1);
    }
    sfx.whoosh(fx.toWorld(o, this.w), false, 0.9);
    this.shake = Math.max(this.shake, 0.35);
  }

  /** the face bowing in where she nears it, easing back once she is through */
  private dent(dt: number) {
    const n = this.fx.vortex.near.value;
    if (this.phase === "hover" || (this.phase === "dash" && !this.entered)) {
      const gap = -G.y - this.front();
      n.set(-this.P.x, this.P.y + MID - G.h, clamp01(1 - gap / 3.2) ** 1.5);
    } else n.z *= Math.exp(-dt * 8);
  }

  // ------------------------------------------------------------------ her, her jets

  /** what the model shows: where she is, her lean, her hands and jets (probe/Probe.tsx draws her) */
  private drive(dt: number) {
    const P = this.P;
    probe.s = wrapS(S0 + P.x);
    probe.z = Z0 + P.z;
    probe.h = P.y;
    probe.yaw = this.yaw;
    probe.pitch = this.lean;
    probe.roll = this.phase === "rise" || this.phase === "hover" ? Math.sin(this.all * 1.7) * 0.05 : 0;
    probe.pitchRate = probe.rollRate = probe.yawRate = 0;
    probe.vs = probe.vz = probe.v = probe.vLat = 0;
    probe.vh = this.V.y;
    probe.grounded = this.phase === "spool" || this.phase === "landed";
    probe.ground = this.floor(P.x, P.z);
    // the antenna and cable swing with her acceleration
    const fwd = this.tmp.set(Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const a = this.tmp2.copy(this.V).sub(this.Vp).divideScalar(Math.max(dt, 1e-3));
    probe.accF = Math.max(-25, Math.min(25, a.dot(fwd)));
    probe.accR = 0;
    probeDrive.thrust = this.still ? Math.min(this.thrust, 0.8) : this.thrust;
    probeDrive.thrustAim = this.aim;
    if (this.jet) {
      this.jet.level(this.thrust);
      this.jet.at(this.fx.toWorld(this.mid(this.tmp), this.w));
    }
  }

  private blend(a: Pose2, b: Pose2, k: number) {
    for (let i = 0; i < 2; i++) {
      const p = a[i];
      const q = b[i];
      const h = this.hands[i];
      h.x = p.x + (q.x - p.x) * k;
      h.y = p.y + (q.y - p.y) * k;
      h.z = p.z + (q.z - p.z) * k;
      h.rx = (p.rx ?? 0) + ((q.rx ?? 0) - (p.rx ?? 0)) * k;
      h.ry = (p.ry ?? 0) + ((q.ry ?? 0) - (p.ry ?? 0)) * k;
      h.rz = (p.rz ?? 0) + ((q.rz ?? 0) - (p.rz ?? 0)) * k;
    }
  }

  /** the jets on the landing: the mist blown flat from under her; sparks streaming off them */
  private wash(dt: number) {
    const th = this.thrust;
    if (th < 0.05 || this.phase === "follow" || this.phase === "hold") return;
    const fx = this.fx;
    const P = this.P;
    const fl = this.floor(P.x, P.z);
    const alt = P.y - REST - fl;
    if (this.aim < 0.6 && alt < 3) {
      const k = 1 - alt / 3;
      this.acc.wash += dt * 28 * th * k;
      while (this.acc.wash >= 1) {
        this.acc.wash -= 1;
        const a = rnd(0, Math.PI * 2);
        const r = rnd(0.1, 0.45);
        const o = this.tmp.set(P.x + Math.cos(a) * r, fl + 0.12, P.z + Math.sin(a) * r);
        const v = this.tmp2.set(Math.cos(a), 0, Math.sin(a)).multiplyScalar(rnd(2.5, 5.5) * th * (0.4 + 0.6 * k));
        fx.mist.spawn(o, v, [rnd(0.4, 0.8), rnd(1.6, 2.8)], rnd(1.4, 2.4), 0);
      }
    }
    // sparks streaming off the jets, from where they really leave the palms: the body writes that
    // back on each frame they fire (last frame's, so only once they were lit then)
    if (probeDrive.thrust <= 0.01) return;
    const S = FLIGHT.sparks;
    this.acc.spark += dt * S.rate * Math.min(1.3, th);
    while (this.acc.spark >= 1) {
      this.acc.spark -= 1;
      const n = probeDrive.nozzles[Math.random() < 0.5 ? 0 : 1];
      const d = this.jetDir.set(...n.dir).transformDirection(fx.inv);
      const size = rnd(S.size[0], S.size[1]);
      // spread round the jet, keeping some of her own motion
      const v = this.tmp3.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * Math.tan(S.spread)).add(d).normalize();
      v.multiplyScalar(rnd(S.speed[0], S.speed[1])).addScaledVector(this.V, S.carry);
      // born down the jet, past the half-length of its own streak (sparks.ts: speed * 0.03 + size),
      // so not even its tail reaches back past the palm
      const o = fx.toLocal(this.tmp2.set(...n.at), this.tmp2).addScaledVector(d, v.length() * 0.03 + size + rnd(0.02, 0.12));
      fx.sparks.spawn(o, v, { kind: "electric", life: rnd(S.life[0], S.life[1]), size, drag: S.drag, floor: fl });
    }
  }

  /** inside the face, waiting (the face covers her) */
  private park() {
    this.P.set(0, FLIGHT.at.y, -G.y + FLIGHT.dash.past);
    this.V.set(0, 0, 0);
    this.thrust = 0;
  }

  // ------------------------------------------------------------------ the camera

  private shoot(dt: number, camera: THREE.PerspectiveCamera) {
    const F = FLIGHT;
    const sh = F.shots;
    const { cam, look } = this;
    let fov = this.fov;
    switch (this.phase) {
      case "spool":
      case "rise": {
        const k = this.phase === "rise" ? ease(this.t / this.riseDur) : 0;
        this.liftCam(k, cam);
        look.copy(this.mid(this.tmp)).lerp(GATE, sh.lift.gate);
        this.liftEnd.copy(cam);
        this.liftLook.copy(look);
        fov = sh.lift.fov;
        break;
      }
      case "hover": {
        const k = ease(this.t / F.hover);
        cam.lerpVectors(this.liftEnd, this.tmp.copy(this.H).add(v3(sh.chase.off)), k);
        look.lerpVectors(this.liftLook, DEEP, k);
        fov = sh.lift.fov + (sh.chase.fov - sh.lift.fov) * k;
        break;
      }
      case "dash": {
        // chasing: falling behind as she pulls away
        const want = this.P.z + sh.chase.off[2];
        cam.x = this.H.x + sh.chase.off[0];
        cam.y = this.H.y + sh.chase.off[1];
        cam.z += (want - cam.z) * (1 - Math.exp(-dt * 4.5));
        cam.z = Math.min(cam.z, -G.y - F.follow.stop);
        look.copy(DEEP);
        fov = sh.chase.fov;
        break;
      }
      case "follow": {
        // up to the face, stopping just short, the lens opening as the throat pulls
        const k = 1 - (1 - clamp01(this.t / (F.follow.dur * 0.85))) ** 3;
        cam.lerpVectors(this.camAt, this.stopPoint(this.tmp), k);
        look.copy(DEEP);
        fov = sh.chase.fov + ((this.still ? sh.chase.fov : F.follow.fov) - sh.chase.fov) * ease(this.t / F.follow.dur);
        break;
      }
      case "hold":
        cam.copy(v3(sh.out.from));
        look.copy(GATE);
        fov = sh.out.fov;
        break;
      case "out":
      case "landed": {
        const tau = this.phase === "out" ? clamp01(this.t / F.out.dur) : 1;
        this.orbit(ease((tau - sh.out.watch) / (1 - sh.out.watch)), cam);
        const mid = this.mid(this.tmp);
        look.copy(GATE).lerp(mid, ease(tau / sh.out.watch));
        look.lerp(mid.add(this.tmp2.set(0, 0.1, -2.5)), ease((tau - 0.6) / 0.4));
        fov = sh.out.fov + (this.fov0 - sh.out.fov) * ease((tau - 0.5) / 0.5);
        break;
      }
    }
    this.fov = fov;
    const pos = this.fx.toWorld(cam, this.tmp);
    const at = this.fx.toWorld(look, this.tmp2);
    // in from wherever the camera was
    const k = ease(this.all / 1.3);
    if (k < 1) {
      pos.lerpVectors(this.camFrom, pos, k);
      at.lerpVectors(this.lookFrom, at, k);
    }
    if (this.shake > 0.001 && !this.still) {
      this.shake *= Math.exp(-dt * 5);
      const a = this.shake * 0.25;
      pos.add(this.w.set(rnd(-a, a), rnd(-a, a), rnd(-a, a)));
    }
    camera.position.copy(pos);
    camera.up.copy(this.up);
    camera.lookAt(at);
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov += (fov - camera.fov) * (1 - Math.exp(-4 * dt));
      camera.updateProjectionMatrix();
    }
  }

  /** the lift shot: behind and beside her start, drifting up and in as she climbs (k 0..1) */
  private liftCam(k: number, out: THREE.Vector3) {
    const L = FLIGHT.shots.lift;
    return out.copy(this.S).add(v3(L.off)).addScaledVector(v3(L.drift), k);
  }

  /** the out shot: from the steps round her left to behind her landing spot (k 0..1) */
  private orbit(k: number, out: THREE.Vector3) {
    const sh = FLIGHT.shots.out;
    const L = this.L;
    const a = v3(sh.from).sub(L);
    const b = v3(sh.end);
    const a0 = Math.atan2(a.z, a.x);
    const turn = wrapPi(Math.atan2(b.z, b.x) - a0);
    const r0 = Math.hypot(a.x, a.z);
    const r1 = Math.hypot(b.x, b.z);
    const ang = a0 + turn * k;
    const r = r0 + (r1 - r0) * k;
    return out.set(L.x + Math.cos(ang) * r, L.y + a.y + (b.y - a.y) * k, L.z + Math.sin(ang) * r);
  }

  /** where she lands coming back out (model frame, her origin) */
  private landing(out: THREE.Vector3) {
    const [x, z] = FLIGHT.out.land;
    return out.set(x, this.floor(x, z) + REST, z);
  }

  /** the portal's light up against the face while she is in the air before it, back after */
  private slideLight(dt: number) {
    const ph = this.phase;
    const want = ph === "spool" || ph === "landed" ? 0 : ph === "out" ? 1 - ease((this.t / FLIGHT.out.dur - 0.5) / 0.5) : 1;
    this.lightK += (want - this.lightK) * (1 - Math.exp(-dt * 3));
    this.fx.light.position.lerpVectors(this.lightRest, v3(FLIGHT.light), this.lightK);
  }

  /** where the camera stops, just short of the face, looking down the throat */
  private stopPoint(out: THREE.Vector3) {
    return out.set(0, G.h, -G.y - FLIGHT.follow.stop);
  }

  // ------------------------------------------------------------------ helpers

  /** a burst of mist blown flat as she lifts off */
  private liftOff() {
    const fl = this.floor(this.P.x, this.P.z);
    for (let i = 0; i < 18; i++) {
      const a = rnd(0, Math.PI * 2);
      const o = this.tmp.set(this.P.x + Math.cos(a) * 0.25, fl + 0.12, this.P.z + Math.sin(a) * 0.25);
      const v = this.tmp2.set(Math.cos(a), 0, Math.sin(a)).multiplyScalar(rnd(3.5, 7));
      this.fx.mist.spawn(o, v, [rnd(0.5, 0.9), rnd(2, 3.2)], rnd(1.4, 2.4), 0);
    }
    sfx.whoosh(this.fx.toWorld(this.P, this.w), false, 0.35);
  }

  /** her middle (model frame) */
  private mid(out: THREE.Vector3) {
    return out.copy(this.P).add(this.w.set(0, MID, 0));
  }

  /** how far forward her front reaches past her origin, leaning */
  private front() {
    return this.P.z + 0.25 + Math.sin(Math.max(0, this.lean)) * 0.6;
  }

  /** a gentle hover bob */
  private bob() {
    return Math.sin(this.all * 2.3) * 0.035;
  }

  /** facing the gate's middle from p */
  private faceGate(p: THREE.Vector3) {
    return Math.atan2(-G.y - p.z, -p.x);
  }

  /** the landing, steps or street under a point (model frame) */
  private floor(x: number, z: number) {
    const h = surface(x, -z);
    return Number.isFinite(h) ? h : PORTAL.floor;
  }
}
