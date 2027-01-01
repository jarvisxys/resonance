import * as THREE from "three/webgpu";
import { whoosh, riser, clunk } from "../audio/sfx";
import { answer, earthPlace, globe } from "../look/earth";
import { SPACE } from "../look/Space";
import { Route } from "../probe/route";
import { WINDOW_FIELD, hitWindow, nearWindow } from "../ring/shieldPass";
import { Antenna, type AntennaMaps } from "./antenna";
import { COMMS } from "./config";
import { MessageDesk } from "./desk";
import { DeskScreen } from "./deskScreen";
import { drive, key, reply, type Drive } from "./sound";
import { aimed, firing, signalAt, signalOn, strokes, useComms } from "./state";
import { Motes, Paths, Shaft, Words } from "./stream";
import { Writer } from "./writer";

// The Uplink, moment by moment.
//
//   rest     the dish faces the boulevard; the desk types sample openings to itself
//   writing  the dish turns to Earth; the desk shows what the visitor types
//   charge   Send: the words on the desk break into light, which runs along the cables, up the tower
//            and into the dish (and waits there, pulsing, until the mail service has said yes)
//   fire     the words leave the dish as a stream of light to India
//   answer   India glows back; the form returns with "Message sent"
//
// If the service says no, the light dies away on the tower and the form is back at once.

type Phase = "rest" | "charge" | "fire" | "answer";

const T = COMMS.time;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
const toward = (v: number, to: number, step: number) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));
/** how the beam gathers speed: slow out of the dish, then gone */
const BEAM_EASE = 2.7;

/** dev: its clock slowed for review captures (window.__commsSlow = 0.3) */
const devSlow = () => (process.env.NODE_ENV !== "production" ? ((window as unknown as { __commsSlow?: number }).__commsSlow ?? 1) : 1);

export class Uplink {
  readonly root = new THREE.Group();
  private antenna: Antenna;
  private screen: DeskScreen;
  private desk: MessageDesk;
  private writer: Writer;
  private climb = new Paths(6);
  private beam = new Paths(1);
  private feed: Motes;
  private out: Motes;
  private words: Words;
  private shaft: Shaft;
  private phase: Phase = "rest";
  /** seconds in this phase; the turn (0..1, before easing); since the visitor left the desk */
  private t = 0;
  private turn = 0;
  private gone = 99;
  private sent = "";
  private charge = 0;
  private emit = T.emit;
  private frames = 0;
  /** where the words go through the window's field, and how long after they leave (s) */
  private gate: { x: number; y: number; after: number } | null = null;
  private passed = false;
  private drive: Drive | null = null;
  private lastTurn = 0;
  private keys = 0;
  private ping = new THREE.Vector3();
  private target = new THREE.Vector3();
  private middle = new THREE.Vector3();
  private v = new THREE.Vector3();
  private facing = { lon: COMMS.india.lon, from: this.middle };

  constructor(scene: THREE.Object3D, maps: AntennaMaps, tier: string, private still: boolean) {
    this.antenna = new Antenna(scene, maps, still);
    this.screen = new DeskScreen(still);
    this.antenna.glass.material = this.screen.material;
    this.desk = new MessageDesk(still);
    this.writer = new Writer(still);
    const many = tier === "low" ? 0.45 : tier === "medium" ? 0.8 : 1;
    const n = (x: number) => Math.round(x * many);
    this.feed = new Motes(this.climb, { n: n(900), travel: T.charge, ease: 1.15, size: 0.018, least: 0.0009, trail: 0.09, twist: 5, bright: 2.2 });
    this.out = new Motes(this.beam, { n: n(2600), travel: T.flight, ease: BEAM_EASE, size: 0.03, least: 0.0008, trail: 0.16, twist: 0.7, bright: 1.7 });
    this.words = new Words(this.beam, T.flight * 1.15, BEAM_EASE);
    this.shaft = new Shaft(this.beam, this.out.time);
    this.root.add(this.antenna.root, this.feed.mesh, this.out.mesh, this.words.mesh, this.shaft.mesh);
    this.antenna.towerPoint(0, 0, COMMS.size.axis, this.middle);
    this.layCables();
    this.aimBeam();
    this.antenna.towerPoint(0, COMMS.size.desk - 0.5, 1.2, this.ping);
  }

  /** the light's way up: from the desk's glass, along its three cables, up both sides to the dish */
  private layCables() {
    const S = COMMS.size;
    const A = this.antenna;
    const el = THREE.MathUtils.degToRad(COMMS.aim.earth[1]);
    const D = S.desk;
    for (let row = 0; row < 6; row++) {
      const x = [-0.42, 0, 0.42][row % 3];
      const s = row < 3 ? -1 : 1;
      const p = (...q: [number, number, number]) => A.towerPoint(q[0], q[1], q[2], new THREE.Vector3());
      const axis = (d: number) => p(0, -d * Math.cos(el), S.axis + d * Math.sin(el));
      this.climb.set(
        row,
        [
          p(x * 2, D - 0.9, 1.86),
          p(x, D - 1.0, 0.6),
          p(x, D - 1.5, 0.14),
          p(x * 1.3, D - 5.6, 0.14),
          p(x * 1.3, D - 9.6, 0.2),
          p(x * 1.3, 8.4, 0.85),
          p(s * 2.6, 6.2, 1.3),
          p(s * 5.2, 4.3, 2.5),
          p(s * 5.2, 2.5, 8.4),
          p(s * 5.2, 0.7, 14),
          p(s * 4.2, 0, S.axis),
          p(s * 1.2, -0.6, S.axis + 0.1),
          axis(S.vertex + 0.6),
          axis(S.feed),
        ],
        (u) => (u < 0.03 ? 0.5 : u < 0.28 ? 0.13 : u < 0.72 ? 0.42 : 0.3),
      );
    }
  }

  /** the words' way out: straight off the dish to India, which faces the ring by then (if it does not,
   *  to the edge of Earth nearest it) */
  private aimBeam() {
    const E = SPACE.earth;
    const A = this.antenna;
    const S = COMMS.size;
    const dir = earthPlace(COMMS.india.lat, COMMS.india.lon, this.v);
    const eye = this.middle.clone().sub(E.centre).normalize();
    const min = 0.56; // how far round still shows from here
    if (dir.dot(eye) < min) {
      const side = dir.clone().addScaledVector(eye, -dir.dot(eye));
      if (side.lengthSq() < 1e-4) side.set(0, 1, 0);
      dir.copy(eye).multiplyScalar(min).addScaledVector(side.normalize(), Math.sqrt(1 - min * min));
    }
    this.target.copy(E.centre).addScaledVector(dir, E.radius);
    const el = THREE.MathUtils.degToRad(COMMS.aim.earth[1]);
    const off = (d: number) => A.towerPoint(0, -d * Math.cos(el), S.axis + d * Math.sin(el), new THREE.Vector3());
    // from the dish's mouth
    const mouth = S.vertex + 4.6;
    this.beam.set(
      0,
      [off(mouth), off(mouth + 60), off(200), off(420).lerp(this.target, 0.15), off(700).lerp(this.target, 0.55), this.target.clone()],
      (u) => 10 * Math.pow(1 - u, 0.8) + 1.2,
    );
    const g = this.beam.through(0, WINDOW_FIELD.z);
    this.gate = g && { x: g.x, y: g.y, after: T.flight * Math.pow(g.u, 1 / BEAM_EASE) };
  }

  private go(p: Phase) {
    this.phase = p;
    this.t = 0;
  }

  frame(rawDt: number, camera: THREE.Camera, pilot: boolean) {
    const dt = Math.min(rawDt, 0.05) * devSlow();
    const st = useComms.getState();
    const near = camera.position.distanceTo(this.middle) < 130;
    this.t += dt;

    // ---- the message's phases
    if (this.phase === "rest") {
      if (st.stage === "sending") {
        this.sent = st.draft.trim() || "Hello";
        this.go("charge");
        this.charge = 0;
        this.feed.time.value = 0;
        this.feed.stop.value = 1e6;
        if (!this.still) {
          useComms.setState({ away: true });
          riser(this.ping, T.charge, 0.5);
        }
      }
    } else if (this.phase === "charge") {
      this.charge = Math.min(1, this.charge + dt / T.charge);
      if (st.stage === "write") {
        // it did not go: the form is back, the light dies away
        this.feed.stop.value = this.feed.time.value;
        useComms.setState({ away: false });
        this.go("rest");
      } else if (st.stage === "sent" && this.charge >= 1 && this.turn >= 1) {
        this.feed.stop.value = this.feed.time.value;
        this.aimBeam();
        const n = this.words.set(this.sent);
        this.emit = Math.min(4.2, Math.max(1.4, n * 0.24));
        this.words.emit.value = this.emit;
        this.words.time.value = 0;
        this.out.time.value = 0;
        this.out.stop.value = this.emit + 0.5;
        this.passed = false;
        this.go("fire");
        whoosh(this.middle, false, 0.9);
      }
    } else if (this.phase === "fire") {
      if (this.t > T.flight * 0.92) {
        answer.pos.value.copy(this.target);
        answer.age.value = 0;
        reply(this.v.copy(this.target).sub(camera.position).setLength(60).add(camera.position));
        this.go("answer");
      }
    } else if (this.t > Math.max(T.answer, this.emit - 0.4)) {
      useComms.setState({ away: false });
      if (this.t > 9) {
        if (st.stage === "sent" && st.focus) this.t = 9; // the glow stays while the visitor does
        else this.go("rest");
      }
    }
    if (this.phase === "answer" && st.stage === "sending") this.go("rest"); // another one, at once

    // ---- the turn: the dish to Earth, and Earth to bring India round to it
    if (!this.still) globe.facing = st.focus || this.phase !== "rest" ? this.facing : null;
    const wants = st.focus || this.phase === "charge" || this.phase === "fire";
    this.gone = wants ? 0 : this.gone + dt;
    const to = wants || this.gone < COMMS.aim.linger ? 1 : 0;
    const was = this.turn;
    if (wants || this.gone >= COMMS.aim.linger) this.turn = this.still ? to : toward(this.turn, to, dt / (to ? COMMS.aim.out : COMMS.aim.back));
    if (this.turn !== was || this.frames === 0) this.antenna.pose(ease(this.turn));
    this.motors(dt, was, near);

    // ---- what the shaders read
    const live = this.phase === "charge";
    signalAt.value = live ? ease(this.charge) * 0.15 + this.charge * 0.85 + (this.charge >= 1 ? 0.04 : 0) : signalAt.value;
    const wait = live && this.charge >= 1 ? 0.75 + 0.25 * Math.sin(this.t * 7) : 1;
    signalOn.value += ((live ? wait : 0) - signalOn.value) * (1 - Math.exp(-dt * (live ? 14 : 2.2)));
    const burst = this.phase === "fire" ? (this.t < this.emit ? 1 + 1.6 * Math.exp(-this.t * 5) : Math.exp(-(this.t - this.emit) * 2.2)) : live ? 0.4 * clamp01(this.charge * 4 - 3) * wait : 0;
    firing.value += (burst - firing.value) * (1 - Math.exp(-dt * 12));
    for (const m of [this.feed, this.out]) if (m.time.value >= 0) m.time.value += dt;
    if (this.words.time.value >= 0) this.words.time.value += dt;
    const s = (x: number) => Math.pow(clamp01(x / T.flight), BEAM_EASE);
    const ft = this.out.time.value;
    // the window's hex field lights where the words go through it, for as long as they do
    const through = this.gate && ft >= 0 ? ft - this.gate.after : -1;
    if (this.gate && through >= 0 && through < this.emit + 0.5) {
      if (!this.passed) hitWindow("message", this.gate.x, this.gate.y);
      this.passed = true;
      nearWindow("message", this.gate.x, this.gate.y, 0, 1);
    }
    this.shaft.head.value = s(ft) * 1.1;
    this.shaft.tail.value = ft > this.emit ? s(ft - this.emit) * 1.1 : -0.06;
    this.shaft.level.value = ft >= 0 ? 0.85 : 0;
    if (answer.age.value >= 0) {
      answer.age.value += dt;
      const a = answer.age.value;
      answer.level.value = clamp01(a / 0.25) * (this.phase === "answer" ? 1 : Math.max(0, answer.level.value - dt / 3));
      if (a > 1 && answer.level.value <= 0) answer.age.value = -1;
      // the glow rides the turning Earth
      if (this.onIndia()) answer.pos.value.copy(SPACE.earth.centre).addScaledVector(this.v, SPACE.earth.radius);
    }
    // the words on the glass let go as the light sets off, and are back with the form
    const lift = live || this.phase === "fire" || (this.phase === "answer" && st.stage === "sent") ? clamp01(live ? this.t / 1.1 : 1) : 0;
    this.screen.lift.value = lift || Math.max(0, this.screen.lift.value - dt * 3);

    // ---- the desk
    if (st.focus && strokes.n !== this.keys) key(this.ping);
    this.keys = strokes.n;
    this.desk.update(dt, pilot, !this.still && (this.phase !== "rest" || st.stage === "sent") && st.stage !== "write", (camera as THREE.PerspectiveCamera).aspect < 1, this.turn);
    this.writer.update(Math.min(rawDt, 0.1), pilot && useComms.getState().focus);
    this.screen.update(dt, {
      near,
      writing: st.focus || this.phase === "charge" || this.phase === "fire",
      text: this.phase === "charge" || this.phase === "fire" ? this.sent : st.draft,
      stage: st.stage,
      ready: this.turn >= 1,
      moving: wants && this.turn < 1,
    });

    // drawn for the first frames (so their shaders are ready), then only while they fly
    this.frames++;
    const prime = this.frames < 40;
    this.feed.mesh.visible = prime || (this.feed.time.value >= 0 && this.feed.time.value < this.feed.stop.value + T.charge * 1.5);
    const flying = prime || (ft >= 0 && ft < this.emit + T.flight * 1.6);
    this.out.mesh.visible = this.words.mesh.visible = this.shaft.mesh.visible = flying;
  }

  /** whether the message landed on India itself (this.v: its direction now) */
  private onIndia() {
    const d = earthPlace(COMMS.india.lat, COMMS.india.lon, this.v);
    return this.target.clone().sub(SPACE.earth.centre).normalize().dot(d) > 0.99;
  }

  /** the drives: heard while it turns, with a clunk as the brakes let go and take hold */
  private motors(dt: number, was: number, near: boolean) {
    const speed = dt > 0 ? Math.abs(ease(this.turn) - ease(was)) / dt : 0;
    const moving = this.turn !== was;
    const had = this.lastTurn !== 0;
    this.lastTurn = moving ? 1 : 0;
    if (moving && !had && near) {
      clunk(this.middle, 0.7);
      this.drive ??= drive(this.middle);
    }
    this.drive?.level(moving ? clamp01(speed * COMMS.aim.out * 0.55) * 0.9 + 0.1 : 0);
    if (!moving && had) {
      clunk(this.middle, 0.9);
      this.drive?.stop();
      this.drive = null;
    }
  }

  /** dev handle for the review scripts */
  devHandle() {
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __uplink: this, __comms: useComms, __commsCfg: COMMS, __Route: Route });
  }

  dispose() {
    this.desk.release();
    this.writer.release();
    this.drive?.stop();
    useComms.setState({ prompt: false, focus: false, away: false, turning: false });
    aimed.value = signalOn.value = firing.value = 0;
    answer.age.value = -1;
    answer.level.value = 0;
    globe.facing = null;
    this.antenna.dispose();
    this.screen.dispose();
    for (const x of [this.feed, this.out, this.words, this.shaft, this.climb, this.beam]) x.dispose();
  }
}
