import * as THREE from "three/webgpu";
import * as sfx from "../audio/sfx";
import { pushEvent, type BotDrive, type HandPose } from "../bot/drive";
import { REST, type WheelBody } from "../bot/wheel";
import { setVeil } from "../look/veil";
import { FLIGHT } from "../portal/config";
import { POSE, type Pose2 } from "../portal/flight";
import type { Sparks } from "../portal/fx/sparks";
import type { SocialCamera } from "./camera";
import { HOME, SOCIAL, TRIP } from "./config";
import type { Gate } from "./gate";
import * as sound from "./sound";

// The visit's cinematic parts (the frame of social/config.ts: floor y = 0, +z out of the portal):
//   tunnel   out of the white she flies down the tunnel (tunnel.ts) on her repulsors, arms swept
//            back, weaving a little, the camera chasing; she slows for the light at its end
//   arrive   through it: a flash, the tunnel gone, she is thrown out over the plaza braking on her
//            palms and drops onto the wet floor on her jets, the camera rising to show the place
//   settle   the jets die, she rights herself, the chase camera eases in behind her: hers to drive
//   home     turned to the portal she lifts off, flies to it (from behind it, round its side: it
//            opens toward the plaza only) and dives in; white, and she comes out of the city's
//            (portal/flight.ts)
// Esc skips each part.

export type VisitPhase = "idle" | "tunnel" | "arrive" | "settle" | "world" | "turn" | "lift" | "dive";

const G = SOCIAL.gate;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** going home from behind the portal: how wide of its ring she swings (m past its radius) */
const AROUND = 3.8;

function bezier(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, u: number, out: THREE.Vector3) {
  const m = 1 - u;
  return out
    .copy(a)
    .multiplyScalar(m * m * m)
    .addScaledVector(b, 3 * m * m * u)
    .addScaledVector(c, 3 * m * u * u)
    .addScaledVector(d, u * u * u);
}

export class Visit {
  phase: VisitPhase = "idle";
  private t = 0;
  private T = 0; // since the trip began
  /** her flight: where, how fast, which way, lean, roll, thrust, jets' aim, hands */
  private P = new THREE.Vector3();
  private V = new THREE.Vector3();
  private Vp = new THREE.Vector3();
  private yaw = Math.PI / 2;
  private lean = 0;
  private roll = 0;
  private thrust = 0;
  private aim = 0;
  private hands: [HandPose, HandPose] = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ];
  /** Bézier of the current leg */
  private A = new THREE.Vector3();
  private B = new THREE.Vector3();
  private C = new THREE.Vector3();
  private D = new THREE.Vector3();
  private dur = 1;
  private yaw0 = 0;
  private yaw1 = 0;
  /** going home from behind the portal: round which side */
  private behind = false;
  private side = 1;
  /** the camera's chase in the tunnel (lagging her sideways) */
  private camX = 0;
  private flash = 0;
  private through = false;
  private acc = { spark: 0 };
  private jet: sfx.Jet | null = null;
  private rush: sound.Loop | null = null;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private tmp3 = new THREE.Vector3();
  private cp = new THREE.Vector3();
  private cl = new THREE.Vector3();

  constructor(
    private body: WheelBody,
    private drive: BotDrive,
    private cam: SocialCamera,
    private gate: Gate,
    private sparks: Sparks,
    private hooks: { tunnel(on: boolean): void; world(): void; leave(): void; still: () => boolean },
  ) {}

  get flying() {
    return this.phase !== "idle" && this.phase !== "world";
  }

  /** in the tunnel or out over the plaza: whether the tunnel is drawn */
  get inTunnel() {
    return this.phase === "tunnel" || (this.phase === "dive" && this.through);
  }

  // ------------------------------------------------------------------ the trip in

  begin() {
    this.go("tunnel");
    this.T = 0;
    this.P.set(0, TRIP.height, TRIP.start);
    this.V.set(0, 0, TRIP.cruise);
    this.yaw = Math.PI / 2;
    this.lean = FLIGHT.lean.fly;
    this.thrust = 1.1;
    this.aim = 1;
    this.camX = 0;
    this.through = false;
    this.blend(POSE.fly, POSE.fly, 1);
    this.hooks.tunnel(true);
    setVeil(1, FLIGHT.white);
    this.jet?.stop();
    this.jet = sfx.jet(this.P);
    this.rush?.stop();
    this.rush = sound.rush();
    this.drive.pose.hands = this.hands;
  }

  /** Esc */
  skip() {
    switch (this.phase) {
      case "tunnel":
      case "arrive":
      case "settle":
        this.land(true);
        this.toWorld();
        break;
      case "turn":
      case "lift":
      case "dive":
        this.leave();
        break;
    }
  }

  /** back to the portal (F at it, or the HUD's button) */
  home() {
    if (this.phase !== "world") return;
    this.go("turn");
    this.P.set(this.body.s, this.body.h, this.body.z);
    this.V.set(0, 0, 0);
    this.yaw = this.yaw0 = this.body.yaw;
    // from behind the portal (it opens toward the plaza only) she goes round its side first
    this.behind = this.P.z < G.z - 0.4;
    this.side = this.P.x >= G.x ? 1 : -1;
    const aimX = this.behind ? G.x + this.side * (G.r + AROUND) : G.x;
    const aimZ = this.behind ? G.z - 1 : G.z + 3.2;
    const toAim = Math.atan2(aimZ - this.P.z, aimX - this.P.x);
    this.yaw1 = Math.hypot(aimZ - this.P.z, aimX - this.P.x) > 0.5 ? toAim : -Math.PI / 2;
    this.lean = 0;
    this.roll = 0;
    this.thrust = 0;
    this.aim = 0;
    this.through = false;
    this.blend(POSE.rest, POSE.rest, 1);
    this.drive.pose.hands = this.hands;
    this.jet?.stop();
    this.jet = sfx.jet(this.P);
    this.cp.copy(this.cam.pos);
    this.cl.copy(this.cam.look);
  }

  frame(dt: number) {
    if (this.phase === "idle" || this.phase === "world") return;
    this.t += dt;
    this.T += dt;
    this.Vp.copy(this.V);
    switch (this.phase) {
      case "tunnel":
        this.tunnel(dt);
        break;
      case "arrive":
        this.arrive();
        break;
      case "settle":
        this.settle(dt);
        break;
      case "turn":
        this.turn();
        break;
      case "lift":
        this.lift();
        break;
      case "dive":
        this.dive(dt);
        break;
    }
    const now = this.phase as VisitPhase; // a part may have ended this frame
    if (now === "idle" || now === "world") return;
    this.flashes(dt);
    this.place(dt);
    this.wash(dt);
    this.shoot(dt);
  }

  private go(p: VisitPhase) {
    this.phase = p;
    this.t = 0;
  }

  private tunnel(dt: number) {
    const z1 = G.z - TRIP.slowFrom;
    const a = (TRIP.exitSpeed ** 2 - TRIP.cruise ** 2) / (2 * TRIP.slowFrom);
    const v = this.P.z < z1 ? TRIP.cruise : Math.sqrt(Math.max(TRIP.exitSpeed ** 2, TRIP.cruise ** 2 + 2 * a * (this.P.z - z1)));
    // weaving, settling onto the middle of the portal for the last stretch
    const calm = 1 - ease((this.P.z - (G.z - 10)) / 8);
    const T = this.T;
    const x = Math.sin(T * 1.1) * TRIP.weave.x * calm;
    const y = TRIP.height + Math.sin(T * 1.7 + 0.6) * TRIP.weave.y * calm;
    const dx = Math.cos(T * 1.1) * 1.1 * TRIP.weave.x * calm;
    this.V.set((x - this.P.x) / Math.max(dt, 1e-3), (y - this.P.y) / Math.max(dt, 1e-3), v);
    this.P.set(x, y, this.P.z + v * dt);
    this.yaw = Math.PI / 2 - dx * 0.05;
    this.roll = -dx * 0.22;
    this.lean = FLIGHT.lean.fly * (0.75 + 0.25 * ((v - TRIP.exitSpeed) / (TRIP.cruise - TRIP.exitSpeed)));
    this.thrust = 0.95 + 0.25 * Math.min(1, v / TRIP.cruise);
    this.aim = 1;
    // the white she came through clearing
    setVeil(1 - ease(this.T / TRIP.clear), FLIGHT.white);
    this.rush?.level(1, v / TRIP.cruise);
    if (this.P.z >= G.z) this.goArrive();
  }

  private goArrive() {
    this.go("arrive");
    // through: the tunnel gone behind a flash, ripples on the portal's face
    this.hooks.tunnel(false);
    this.flash = 1;
    this.through = true;
    this.gate.through(this.P.x, this.P.y + 0.36, 1);
    sfx.whoosh({ x: G.x, y: G.y, z: G.z }, true, 0.9);
    this.rush?.stop();
    this.rush = null;
    this.cam.kick(0.4);
    const [lx, lz] = SOCIAL.land;
    this.A.copy(this.P);
    this.B.copy(this.P).add(this.tmp.set(0, 0.35, (TRIP.exitSpeed * TRIP.arrive) / 3));
    this.C.set(lx, REST + 2.2, lz - 0.6);
    this.D.set(lx, REST, lz);
    this.dur = TRIP.arrive;
  }

  private arrive() {
    const tau = clamp01(this.t / this.dur);
    const u = 1 - (1 - tau) ** 1.6;
    const prev = this.tmp3.copy(this.P);
    bezier(this.A, this.B, this.C, this.D, u, this.P);
    this.V.copy(this.P).sub(prev).divideScalar(Math.max(1e-3, 1 / 60));
    this.yaw = Math.PI / 2;
    this.roll *= 0.9;
    // braking on her palms, then down on her jets
    this.lean = FLIGHT.lean.brake * ease(tau / 0.15) * (1 - ease((tau - 0.5) / 0.4));
    if (tau < 0.4) this.blend(POSE.fly, POSE.brake, ease(tau / 0.15));
    else this.blend(POSE.brake, POSE.lift, ease((tau - 0.4) / 0.3));
    this.aim = 1 - ease((tau - 0.35) / 0.35);
    this.thrust = 1.25 - 0.45 * ease((tau - 0.3) / 0.5);
    if (tau >= 1) this.land(false);
  }

  /** on the floor at the landing spot */
  private land(skipped: boolean) {
    const [lx, lz] = SOCIAL.land;
    this.P.set(lx, REST, lz);
    this.V.set(0, 0, 0);
    this.lean = this.roll = 0;
    this.yaw = Math.PI / 2;
    const b = this.body;
    b.s = lx;
    b.z = lz;
    b.h = REST;
    b.ground = 0;
    b.grounded = true;
    b.yaw = Math.PI / 2;
    b.pitch = b.roll = b.pitchRate = b.rollRate = b.yawRate = 0;
    b.vh = b.vs = b.vz = b.v = b.vLat = 0;
    this.hooks.tunnel(false);
    this.rush?.stop();
    this.rush = null;
    if (skipped) {
      setVeil(0);
      this.flash = 0;
      this.thrust = 0;
      this.blend(POSE.rest, POSE.rest, 1);
      return;
    }
    pushEvent(this.drive, "land");
    sfx.thud({ x: lx, y: 0, z: lz }, 0.7);
    this.cam.kick(0.3);
    // a splash of glints off the wet stone
    for (let i = 0; i < 26; i++) {
      const a = rnd(0, Math.PI * 2);
      const o = this.tmp.set(lx + Math.cos(a) * 0.25, 0.03, lz + Math.sin(a) * 0.25);
      const v = this.tmp2.set(Math.cos(a) * rnd(0.8, 2.2), rnd(0.6, 1.8), Math.sin(a) * rnd(0.8, 2.2));
      this.sparks.spawn(o, v, { kind: "electric", life: rnd(0.3, 0.6), size: rnd(0.006, 0.011), drag: 2.5, floor: 0.005 });
    }
    this.go("settle");
    // the chase takes over from the reveal, behind her
    this.cam.handFrom(Math.PI / 2);
  }

  private settle(dt: number) {
    const k = ease(this.t / 0.6);
    this.blend(POSE.lift, POSE.rest, k);
    this.thrust = Math.max(0, this.thrust - dt * 3);
    this.aim = 0;
    if (this.t >= TRIP.settle) this.toWorld();
  }

  private toWorld() {
    this.go("world");
    this.thrust = 0;
    this.aim = 0;
    this.drive.thrust = 0;
    this.drive.thrustAim = 0;
    this.drive.pose.hands = [null, null];
    this.jet?.stop();
    this.jet = null;
    setVeil(0);
    this.flash = 0;
    if (!this.cam.focusOn) this.cam.handFrom(this.body.yaw);
    this.hooks.world();
  }

  // ------------------------------------------------------------------ home

  private turn() {
    const k = ease(this.t / HOME.turn);
    this.yaw = this.yaw0 + wrapPi(this.yaw1 - this.yaw0) * k;
    this.blend(POSE.rest, POSE.lift, k);
    this.thrust = 0.7 * k;
    this.aim = 0;
    if (this.t >= HOME.turn) {
      this.go("lift");
      // up and over to a hover in front of the portal (from behind it, swinging wide round its side)
      const H = this.tmp.set(G.x, G.y - 0.35, G.z + 3.0);
      const d = H.distanceTo(this.P);
      this.A.copy(this.P);
      if (this.behind) {
        const x = G.x + this.side * (G.r + AROUND);
        this.dur = Math.max(HOME.lift * 1.6, Math.min(5, (d + 6) / 6));
        this.B.set(x, this.P.y + 1.6, Math.min(this.P.z + 1, G.z - 1));
        this.C.set(x, H.y + 0.6, G.z + 5);
      } else {
        this.dur = Math.max(HOME.lift, Math.min(4, d / 6));
        this.B.copy(this.P).add(this.tmp2.set(0, 1.6, 0));
        this.C.copy(H).add(this.tmp2.set(0, 0.6, 2.2));
      }
      this.D.copy(H);
      this.yaw0 = this.yaw;
    }
  }

  private lift() {
    const tau = clamp01(this.t / this.dur);
    const u = ease(tau);
    const prev = this.tmp3.copy(this.P);
    bezier(this.A, this.B, this.C, this.D, u, this.P);
    this.V.copy(this.P).sub(prev).multiplyScalar(60);
    // facing where she goes, then the portal
    const h = Math.hypot(this.V.x, this.V.z);
    const want = h > 0.4 && tau < 0.8 ? Math.atan2(this.V.z, this.V.x) : -Math.PI / 2;
    this.yaw += wrapPi(want - this.yaw) * 0.08;
    this.lean = FLIGHT.lean.fly * 0.5 * Math.sin(Math.PI * tau);
    this.blend(POSE.lift, POSE.lift, 1);
    this.thrust = 1.05;
    this.aim = 0.3 * Math.sin(Math.PI * tau);
    if (tau >= 1) {
      this.go("dive");
      this.A.copy(this.P);
      this.yaw0 = this.yaw;
    }
  }

  private dive(dt: number) {
    const D = HOME.dive;
    const tau = this.t / D;
    // swept back, leaning in, faster and faster into the face
    const a = ease(tau / 0.25);
    this.blend(POSE.lift, POSE.fly, a);
    this.yaw += wrapPi(-Math.PI / 2 - this.yaw) * Math.min(1, dt * 8);
    this.lean = FLIGHT.lean.dash * a;
    this.thrust = 1.3;
    this.aim = 1;
    const speed = 2 + 16 * tau * tau;
    this.V.set((G.x - this.P.x) * 3, (G.y - 0.36 - this.P.y) * 3, -speed);
    this.P.addScaledVector(this.V, dt);
    // the face bows in as she nears it, ripples where she goes through
    const gap = this.P.z - G.z;
    const near = this.gate.vortex.near.value;
    near.set(this.P.x - G.x, this.P.y + 0.36 - G.y, clamp01(1 - gap / 3.2) ** 1.5);
    this.gate.vortex.rush.value = ease(tau);
    if (!this.through && gap <= 0) {
      this.through = true;
      this.gate.through(this.P.x, this.P.y + 0.36, 1);
      sfx.whoosh({ x: G.x, y: G.y, z: G.z }, true, 1);
    }
    const w = HOME.white;
    setVeil(ease((this.t - (D - w)) / w), FLIGHT.white);
    if (this.t >= D) this.leave();
  }

  private leave() {
    setVeil(1, FLIGHT.white);
    this.gate.vortex.near.value.z = 0;
    this.gate.vortex.rush.value = 0;
    this.reset();
    this.hooks.leave();
  }

  /** everything back to rest (and her at the landing, for the next visit) */
  reset() {
    this.phase = "idle";
    this.jet?.stop();
    this.jet = null;
    this.rush?.stop();
    this.rush = null;
    this.thrust = 0;
    this.drive.thrust = 0;
    this.drive.thrustAim = 0;
    this.drive.pose.hands = [null, null];
    this.flash = 0;
  }

  // ------------------------------------------------------------------ her, the camera

  private blend(a: Pose2, b: Pose2, k: number) {
    for (let i = 0; i < 2; i++) {
      const p = a[i] as HandPose;
      const q = b[i] as HandPose;
      const h = this.hands[i];
      h.x = p.x + (q.x - p.x) * k;
      h.y = p.y + (q.y - p.y) * k;
      h.z = p.z + (q.z - p.z) * k;
      h.rx = (p.rx ?? 0) + ((q.rx ?? 0) - (p.rx ?? 0)) * k;
      h.ry = (p.ry ?? 0) + ((q.ry ?? 0) - (p.ry ?? 0)) * k;
      h.rz = (p.rz ?? 0) + ((q.rz ?? 0) - (p.rz ?? 0)) * k;
    }
  }

  private flashes(dt: number) {
    if (this.flash <= 0) return;
    this.flash = Math.max(0, this.flash - dt / TRIP.flash);
    setVeil(0.6 * this.flash, FLIGHT.white);
  }

  /** what the model shows (SocialWorld draws her from the body) */
  private place(dt: number) {
    const b = this.body;
    const P = this.P;
    b.s = P.x;
    b.z = P.z;
    b.h = P.y;
    b.yaw = this.yaw;
    b.pitch = this.lean;
    b.roll = this.roll + (this.phase === "turn" || this.phase === "lift" ? Math.sin(this.T * 1.7) * 0.04 : 0);
    b.pitchRate = b.rollRate = b.yawRate = 0;
    b.vs = b.vz = b.v = b.vLat = 0;
    b.vh = this.V.y;
    b.grounded = this.phase === "settle" || this.phase === "turn";
    b.ground = 0;
    const fwd = this.tmp.set(Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const a = this.tmp2.copy(this.V).sub(this.Vp).divideScalar(Math.max(dt, 1e-3));
    b.accF = Math.max(-25, Math.min(25, a.dot(fwd)));
    b.accR = 0;
    const still = this.hooks.still();
    this.drive.thrust = still ? Math.min(this.thrust, 0.8) : this.thrust;
    this.drive.thrustAim = this.aim;
    this.drive.pose.hands = this.phase === "settle" && this.t > 0.6 ? [null, null] : this.hands;
    if (this.jet) {
      this.jet.level(this.thrust);
      this.jet.at(this.tmp3.set(P.x, P.y, P.z));
    }
  }

  /** sparks streaming off her jets, from where they really leave the palms (bot/repulsor.ts) */
  private wash(dt: number) {
    const d = this.drive;
    if (d.thrust <= 0.01) return;
    const S = FLIGHT.sparks;
    this.acc.spark += dt * S.rate * Math.min(1.3, this.thrust);
    while (this.acc.spark >= 1) {
      this.acc.spark -= 1;
      const n = d.nozzles[Math.random() < 0.5 ? 0 : 1];
      const dir = this.tmp.set(...n.dir);
      const size = rnd(S.size[0], S.size[1]);
      const v = this.tmp2.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * Math.tan(S.spread)).add(dir).normalize();
      v.multiplyScalar(rnd(S.speed[0], S.speed[1])).addScaledVector(this.V, S.carry);
      const o = this.tmp3.set(...n.at).addScaledVector(dir, v.length() * 0.03 + size + rnd(0.02, 0.12));
      this.sparks.spawn(o, v, { kind: "electric", life: rnd(S.life[0], S.life[1]), size, drag: S.drag, floor: 0.005 });
    }
  }

  private shoot(dt: number) {
    const P = this.P;
    const cp = this.cp;
    const cl = this.cl;
    switch (this.phase) {
      case "tunnel": {
        const C = TRIP.chase;
        this.camX += (P.x * 0.5 - this.camX) * (1 - Math.exp(-3 * dt));
        cp.set(this.camX, P.y + C.up, P.z - C.back);
        cl.set(P.x * 0.7, P.y + 0.25, P.z + 6);
        this.cam.shot(cp, cl, C.fov);
        break;
      }
      case "arrive": {
        // rising out of the chase to show the plaza, still behind her
        const C = TRIP.chase;
        const R = TRIP.reveal;
        const k = ease(this.t / this.dur);
        const [lx, lz] = SOCIAL.land;
        const chaseP = this.tmp.set(this.camX, P.y + C.up, P.z - C.back);
        const revealP = this.tmp2.set(lx, REST + R.up, lz - R.back);
        cp.lerpVectors(chaseP, revealP, k);
        const chaseL = this.tmp3.set(P.x * 0.7, P.y + 0.25, P.z + 6);
        cl.lerpVectors(chaseL, this.tmp.set(lx, 1.2, lz + 6), k);
        this.cam.shot(cp, cl, C.fov + (R.fov - C.fov) * k);
        break;
      }
      case "turn":
      case "lift":
      case "dive": {
        // behind and above her, toward the portal; diving, pushing in after her to just short of
        // the face
        const back = this.phase === "dive" ? 4.2 - 2.2 * ease(this.t / HOME.dive) : 4.4;
        const up = this.phase === "dive" ? 0.9 : 1.4;
        const fwd = this.tmp.set(G.x - P.x, 0, G.z - P.z);
        if (fwd.lengthSq() < 0.01) fwd.set(0, 0, -1);
        fwd.normalize();
        const want = this.tmp2.copy(P).addScaledVector(fwd, -back);
        want.y = P.y + up;
        if (this.phase === "dive") want.z = Math.max(want.z, G.z + 0.6);
        cp.lerp(want, 1 - Math.exp(-4 * dt));
        cl.lerp(this.tmp3.set(G.x, G.y - 0.4, G.z), 1 - Math.exp(-3 * dt));
        this.cam.shot(cp, cl, this.phase === "dive" ? 64 + 16 * ease(this.t / HOME.dive) : 62);
        break;
      }
    }
  }

  dispose() {
    this.reset();
  }
}

