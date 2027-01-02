import * as THREE from "three/webgpu";
import { pushEvent } from "../../bot/drive";
import { REST } from "../../bot/wheel";
import { flying } from "../../districts/travel";
import { tallView } from "../../focus";
import { input, takeUse, view } from "../../input";
import { setVeil } from "../../look/veil";
import { probeAway } from "../../probe/away";
import { probe, probeDrive } from "../../probe/physics";
import { Route } from "../../probe/route";
import { Steer } from "../../probe/steer";
import { upAt, wrapS } from "../../ring/geometry";
import { useWorld } from "../../store";
import { HAND } from "./config";
import { HAND_S, bridgeAt, toModel } from "./ground";
import type { HandModel } from "./model";
import { Player, clips, mj } from "./motion";
import { RideCam, SHOTS } from "./shots";
import { CUES, HandSound } from "./sound";
import { handAction, useHand, type HandStage } from "./state";

// A visit to the giant hand, moment by moment.
//
//   free   it stands and breathes, turns toward Lyra when she is about, waves and beckons when she comes near
//          (she looks up and waves back); at its console F calls it
//   down   she rolls to the boarding deck while the hatch opens and the hand bows; it lays its palm level
//          with the deck, the bridge comes out, she rolls on and turns round, the fingers close, the thumb
//          locks, and it carries her down; the doors shut over her and the picture goes dark
//   lab    the Robotics Lab (until it is built: its name on the dark)
//   up     the same way back: the doors open, it rises, opens, and she rolls off and turns round; the visitor
//          has her again as the hand stands up before her and the hatch closes
//
// The clips are the film's (motion.py). Their clock waits where Lyra must have got somewhere first. Esc goes
// on to the next part. With reduced motion there is no ride: the picture fades to the lab and back.

const R = HAND.ride;
const W = HAND.watch;
const HALF_PI = Math.PI / 2;
/** how long the lab's name stands until the lab is there (s), and how fast the veil falls on Esc (s) */
const STUB = 3.4;
const QUICK = 0.4;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const clamp01 = (x: number) => clamp(x, 0, 1);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** a place of the model's plan, as Lyra's routes have it (along the ring from the hatch, across it) */
const spot = ([x, y]: readonly [number, number]) => ({ x: -x, z: HAND.z + y });
/** where she stands on the palm once it lies level with the deck */
const ON = [R.touch[0], HAND.arm.y - R.touch[1]] as const;
const BLOCKS = HAND.blocks.map(({ x, y }) => ({ x0: -x[1], x1: -x[0], z0: HAND.z + y[0], z1: HAND.z + y[1] }));

export class Visit {
  readonly player = new Player(clips.greet);
  private phase: HandStage = "idle";
  /** seconds in the phase */
  private t = 0;
  /** her part of it: on her way to the deck, waiting, rolling on, on the palm, rolling off, turning round, off */
  private her: "come" | "wait" | "roll" | "palm" | "leave" | "turn" | "off" = "off";
  private steer: Steer;
  private cam: RideCam;
  private sound: HandSound;
  /** the palm under her wheel: its height, and how far she is with it (0 still on the deck's plan) */
  private palm = 0;
  private with = 0;
  private spin = 0;
  private stood = { s: 0, z: 0 };
  private greeted = false;
  private waved = false;
  /** the veil: now, where to, how fast (1/s) */
  private dark = { now: 0, to: 0, rate: 1 };
  private called = { yaw: 0, pitch: 0 };
  private door = 0;
  private turning = 0;
  /** how much of her look is on the hand */
  private regard = 0;
  private p = new THREE.Vector3();

  constructor(
    private hand: HandModel,
    private still: boolean,
  ) {
    this.player.jump(clips.greet, 99);
    this.steer = new Steer((b) => (this.her === "palm" ? this.palm : bridgeAt(...toModel(b.s, b.z))));
    this.cam = new RideCam((x, y, h, out) => hand.point(x, y, h, out), upAt(HAND_S, new THREE.Vector3()), still);
    this.sound = new HandSound((x, y, h) => hand.point(x, y, h, new THREE.Vector3()));
  }

  warmViews() {
    return this.cam.views();
  }

  get riding() {
    return this.phase !== "idle";
  }

  // ------------------------------------------------------------------ the frame

  /** before Lyra's own frame: it places her and the camera while it carries her. `held`: a review holds the pose */
  frame(dt: number, camera: THREE.PerspectiveCamera, aspect: number, held = false) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    const p = this.player;
    const was = this.phase;
    const skip = handAction.skip;
    handAction.skip = false;
    let rate = 0;
    if (was === "idle") rate = this.free(dt, camera);
    else if (this.still) this.fade(skip);
    else if (was === "down") rate = this.down(skip);
    else if (was === "lab") this.lab(skip);
    else rate = this.up(skip);

    if (!held && !this.still) p.step(dt, rate);
    this.hand.pose(p.state);
    if (this.riding && !this.still) {
      this.carry(dt);
      this.cam.frame(dt, p.on(clips.board) ? SHOTS.board : SHOTS.back, p.clock, camera, aspect);
    }
    this.look(dt);
    this.veil(dt);
    this.hum(dt);
  }

  // ------------------------------------------------------------------ nobody aboard

  private free(dt: number, camera: THREE.PerspectiveCamera) {
    const p = this.player;
    const pilot = useWorld.getState().mode === "pilot" && !flying();
    const [x, y] = toModel(probe.s, probe.z);
    const d = Math.hypot(x, y - HAND.arm.y);

    // it turns toward her, and leans over when she is close
    const about = clamp01((W.from[0] - d) / (W.from[0] - W.from[1]));
    const a = THREE.MathUtils.radToDeg(Math.atan2(-x, y - HAND.arm.y));
    const front = clamp01((150 - Math.abs(a)) / 50);
    const go = (k: "yaw" | "pitch", to: number) => {
      const step = (to - p.aim[k]) * (1 - Math.exp(-W.rate * dt));
      p.aim[k] += clamp(step, -W.speed * dt, W.speed * dt);
    };
    go("yaw", clamp(a, -W.turn, W.turn) * about * front);
    go("pitch", W.lean * clamp01((W.close[0] - d) / (W.close[0] - W.close[1])) * front);

    // and the visitor's camera looks up at it
    const S = W.sight;
    const off = Math.abs(wrap(Math.atan2(HAND.arm.y - y, x) - view.yaw));
    tallView.top = Math.atan2(W.tip - probe.h - 1, d + 4);
    tallView.k = pilot ? mj((S[0] - d) / (S[0] - S[1])) * mj((W.facing[0] - off) / (W.facing[0] - W.facing[1])) : 0;

    // it greets whoever comes near, once; she waves back
    if (d > W.forget) this.greeted = false;
    if (pilot && !this.greeted && p.over && d < W.greet && probe.h < REST + 0.5 && !this.still) {
      p.play(clips.greet);
      this.greeted = true;
      this.waved = false;
    }
    const greeting = p.on(clips.greet) && !p.over;
    if (greeting && !this.waved && p.clock > W.wave) {
      this.waved = true;
      if (pilot && probe.speed < 5) pushEvent(probeDrive, "wave");
    }

    // F at the console; not before it stands again after a ride
    const Z = HAND.zone;
    const near = pilot && (greeting || p.over) && x > Z.x[0] && x < Z.x[1] && y > Z.y[0] && y < Z.y[1] && probe.h < REST + 0.8;
    if (useHand.getState().prompt !== near) useHand.setState({ prompt: near });
    const call = handAction.call;
    handAction.call = false;
    if (near && (takeUse() || call)) this.call(camera);
    return p.over ? 0 : 1;
  }

  private to(phase: HandStage) {
    this.phase = phase;
    this.t = 0;
    useHand.setState({ stage: phase, prompt: false });
  }

  private call(camera: THREE.PerspectiveCamera) {
    this.to("down");
    tallView.k = 0;
    this.greeted = true;
    useWorld.getState().setMode("hand");
    probeAway.hold = probeAway.posed = true;
    this.cam.begin(camera);
    if (this.still) {
      this.dark = { now: 0, to: 1, rate: 1 / QUICK };
      return;
    }
    this.called = { ...this.player.aim };
    this.player.play(clips.board);
    this.steer.go(HAND_S, new Route(HAND_S, this.at(), spot(R.wait), spot(R.wait), { solid: BLOCKS }));
    this.her = "come";
    this.with = this.spin = 0;
  }

  /** where she is, as her routes have it */
  private at() {
    const [x, y] = toModel(probe.s, probe.z);
    return spot([x, y]);
  }

  // ------------------------------------------------------------------ the ride

  private down(skip: boolean) {
    const p = this.player;
    const t = p.clock;
    // it gives up looking at her as it bows
    const k = 1 - mj(t / 1.8);
    p.aim.yaw = this.called.yaw * k;
    p.aim.pitch = this.called.pitch * k;
    if (this.her === "come" && this.steer.done) {
      this.her = "wait";
      this.steer.face(-HALF_PI);
    } else if (this.her === "wait" && this.steer.done && t >= R.go) {
      this.her = "roll";
      this.steer.go(HAND_S, new Route(HAND_S, this.at(), spot(R.bridge), spot(ON), { top: R.top }));
    } else if (this.her === "roll" && this.steer.done) {
      this.her = "palm";
      this.stood = { s: probe.s, z: probe.z };
    }
    if (skip) this.dark = { now: this.dark.now, to: 1, rate: 1 / QUICK };
    else if (t >= HAND.veil.shut[0] && !this.dark.to) this.dark = { now: 0, to: 1, rate: 1 / (HAND.veil.shut[1] - HAND.veil.shut[0]) };
    if (this.dark.now >= 1) this.to("lab");
    const wait = this.her === "come" || (this.her === "wait" && !this.steer.done) ? R.go : this.her === "roll" ? R.over : Infinity;
    return t < wait ? 1 : 0;
  }

  /** the lab: its name for a moment, until it is built; then back up */
  private lab(skip: boolean) {
    if (this.t < (skip ? 0 : STUB)) return;
    this.to("up");
    this.her = "palm";
    this.with = this.spin = 1;
    this.player.aim.yaw = this.player.aim.pitch = 0;
    this.player.jump(clips.back);
  }

  private up(skip: boolean) {
    const p = this.player;
    const t = p.clock;
    if (t >= HAND.veil.open[0] && this.dark.to) this.dark = { now: this.dark.now, to: 0, rate: 1 / (HAND.veil.open[1] - HAND.veil.open[0]) };
    if (skip) {
      p.jump(clips.back, R.clear);
      this.land();
      this.end();
      return 1;
    }
    if (this.her === "palm" && t >= R.leave) {
      this.her = "leave";
      this.steer.go(HAND_S, new Route(HAND_S, this.at(), spot(R.off), spot(R.out), { top: R.top }));
    } else if (this.her === "leave" && this.steer.done) {
      this.her = "turn";
      this.steer.face(-HALF_PI);
    } else if (this.her === "turn" && this.steer.done) {
      this.end();
      return 1;
    }
    const [, y] = toModel(probe.s, probe.z);
    return this.her === "leave" && y < HAND.deck.y[1] && t >= R.clear ? 0 : 1;
  }

  /** reduced motion: the picture fades to the lab and back; she is beside the deck again */
  private fade(skip: boolean) {
    if (this.phase === "down" && this.dark.now >= 1) this.to("lab");
    else if (this.phase === "lab" && this.t > (skip ? 0 : STUB)) {
      this.to("up");
      this.land();
      this.dark = { now: 1, to: 0, rate: 1 / QUICK };
    } else if (this.phase === "up" && this.dark.now <= 0) this.end();
  }

  /** her frame: on her way, or on the palm wherever it goes */
  private carry(dt: number) {
    if (this.her !== "palm") {
      this.steer.step(dt);
      return;
    }
    const [x, y, z] = R.touch;
    const at = this.p.set(x, z, -y).applyMatrix4(this.hand.rig.bones.get("wrist")!.matrixWorld);
    this.with = Math.min(1, this.with + dt / 0.5);
    this.spin = Math.min(1, this.spin + dt / R.spin);
    const k = mj(this.with);
    this.palm = at.y;
    const [s, across] = [HAND_S - at.x, HAND.z - at.z];
    this.steer.put(wrapS(s + (1 - k) * (this.stood.s - s)), across + (1 - k) * (this.stood.z - across), -HALF_PI + Math.PI * mj(this.spin), 0, dt);
  }

  /** she stands before the deck, facing the hand */
  private land() {
    const { x, z } = spot(R.out);
    probe.s = wrapS(HAND_S + x);
    probe.z = z;
    probe.yaw = -HALF_PI;
    probe.h = REST;
  }

  private end() {
    probe.ground = 0;
    probe.grounded = true;
    probe.vs = probe.vz = probe.vh = probe.v = probe.vLat = probe.yawRate = 0;
    // whatever was pressed or dragged on the way is not meant for now
    input.hopQueued = false;
    input.lookDX = input.lookDY = input.zoom = 0;
    this.release();
    this.to("idle");
  }

  private release() {
    this.her = "off";
    probeAway.hold = probeAway.posed = false;
    this.dark = { now: this.dark.now, to: 0, rate: 1 / QUICK };
    if (useWorld.getState().mode === "hand") useWorld.getState().setMode("pilot");
  }

  // ------------------------------------------------------------------ what goes with it

  /** her eyes: up at the hand as it greets and bows, round at the fingers as they close */
  private look(dt: number) {
    const p = this.player;
    const greeting = p.on(clips.greet) && !p.over && useWorld.getState().mode === "pilot" && probe.speed < 2.5;
    const waiting = this.phase === "down" && (this.her === "come" || this.her === "wait");
    const held = this.riding && this.her === "palm";
    const want = !this.still && (greeting || waiting || held) ? 1 : 0;
    if (!want && !this.regard) return;
    this.regard += clamp(want - this.regard, -dt * 2.2, dt * 2.2);
    const d = probeDrive;
    if (!want && this.regard < 0.02) {
      this.regard = 0;
      d.pose.head.yaw = d.pose.head.pitch = d.pose.head.roll = 0;
      d.force = null;
      return;
    }
    let yaw = 0;
    let pitch = 0;
    if (held) {
      const t = p.clock;
      const board = p.on(clips.board);
      // the fingers come one after the other, then the thumb; then it takes her weight
      yaw = board ? 0.75 * Math.sin((t - 10.4) * 1.5) * clamp01((t - 10.4) / 0.8) * clamp01((15.2 - t) / 1.2) : 0.5 * Math.sin(t * 0.9) * clamp01((7.5 - t) / 1.5);
      pitch = board ? -0.3 * clamp01((t - 10.8) / 1) + 0.25 * clamp01((t - 15.4) / 1) : -0.35 * clamp01(t / 2) * clamp01((7 - t) / 1.5);
      d.force = board && t > 14.6 && t < 15.9 ? "surprised" : t > 15.9 || !board ? "happy" : "curious";
    } else {
      // at its palm
      const q = this.p.set(0, -1, -5).applyMatrix4(this.hand.rig.bones.get("wrist")!.matrixWorld);
      const [x, y] = toModel(probe.s, probe.z);
      const ds = -(q.x - x);
      const dz = -q.z - y;
      yaw = clamp(-wrap(Math.atan2(dz, ds) - probe.yaw), -0.95, 0.95);
      pitch = -clamp(Math.atan2(q.y - probe.h, Math.hypot(ds, dz)), -0.3, 0.6);
      d.force = waiting ? "star" : null;
    }
    d.pose.head.yaw = yaw * this.regard;
    d.pose.head.pitch = pitch * this.regard;
    d.pose.head.roll = 0;
  }

  private veil(dt: number) {
    const D = this.dark;
    if (D.now === D.to) return;
    D.now = clamp01(D.now + Math.sign(D.to - D.now) * Math.min(Math.abs(D.to - D.now), D.rate * dt));
    setVeil(D.now * D.now * (3 - 2 * D.now), HAND.veil.color);
  }

  /** its noises, the turning beacons, the jolts */
  private hum(dt: number) {
    const p = this.player;
    const s = p.state;
    const now = s.door * 6 + s.bridge * 4;
    const doors = Math.min(1, Math.abs(now - this.door) / Math.max(dt, 1e-3) / 4);
    this.door = now;
    const busy = this.riding || (p.on(clips.back) && !p.over) ? 1 : 0;
    this.turning += clamp(busy - this.turning, -dt * 1.5, dt * 1.5);
    this.hand.shared.working.value = this.turning;
    const cues = p.on(clips.board) ? CUES.board : p.on(clips.back) ? CUES.back : null;
    for (const [when, what, , power] of cues ?? []) if (what === "lock" && this.riding && p.clock >= when && p.clock - dt < when) this.cam.jolt(0.02 * power);
    this.sound.frame(dt, p, doors, cues);
  }

  dispose() {
    this.sound.stop();
    tallView.k = 0;
    if (this.riding) this.release();
    setVeil(0);
    useHand.setState({ stage: "idle", prompt: false });
  }
}
