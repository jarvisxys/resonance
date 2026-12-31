"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../gltf";
import { colors } from "@/styles/tokens";
import { signatureBot } from "@/content";
import { ASSEMBLY, CABLE_AT, partOffset } from "./assembly";
import { PatchCable } from "./cable";
import { takeCues, takeEvents, type BotDrive, type Expression, type ScreenCue, type ScreenProgram } from "./drive";
import { FaceScreen } from "./face";
import type { Ghost } from "./ghost";
import { Repulsors } from "./repulsor";
import { makeDecal } from "./decal";
import { AXLE_DROP } from "./wheel";
import { useLoad } from "../load";

const GREETING = `HI, I'M ${signatureBot.name.toUpperCase()}!`;

// The Probe: RESONANCE's signature character, a little piece of audio gear that
// balances on one wheel. The body is a speaker cabinet with a woofer for a heart, the
// head is a screen with headphones and a coiled-cable antenna, and it rides a chunky
// tyre with vinyl-record hubs on a sprung fork. The model is hand-built in Blender
// (D:\RESONANCE_assets\blender\source\probe.blend) and exported with named parts;
// everything that moves is animated here from the wheel physics in `drive`.
//
// Axes: the group this returns faces +X with +Y up (+Z is the Probe's right). Inside
// the glTF the model faces +Z and +X is the Probe's left.

export const PROBE_URL = "/models/probe.glb";

const BPM = 112; // idle groove until the music engine drives this (phase 4)

/** What the screen plays on its own when the Probe is idle and awake. */
const IDLE_PROGRAMS: { cue: ScreenCue; weight: number }[] = [
  { cue: { program: "eq" }, weight: 0.4 },
  { cue: { program: "wave", dur: 2.6 }, weight: 0.25 },
  { cue: { program: "note" }, weight: 0.22 },
  { cue: { program: "heart", dur: 1.8 }, weight: 0.13 },
];
const pickIdle = () => {
  let r = Math.random();
  for (const p of IDLE_PROGRAMS) {
    r -= p.weight;
    if (r <= 0) return p.cue;
  }
  return IDLE_PROGRAMS[0].cue;
};
const IDLE_SCREEN = new Set(IDLE_PROGRAMS.map((p) => p.cue.program));

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
/** Per-frame writes to three.js objects built in useMemo (kept out of React's sight). */
const put = <T extends object>(target: T | null | undefined, props: Partial<T>) => {
  if (target) Object.assign(target, props);
};

/** Soft night-city reflections for the shell: dark sky, neon strips, a warm street. */
let envCache: THREE.Texture | null = null;
export function cityEnv() {
  if (envCache) return envCache;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#1a1830");
  g.addColorStop(0.45, "#2a2a3c");
  g.addColorStop(0.55, "#121218");
  g.addColorStop(1, "#08080c");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  const blob = (x: number, y: number, w: number, h: number, col: string, a: number) => {
    ctx.save();
    ctx.globalAlpha = a;
    ctx.filter = "blur(10px)";
    ctx.fillStyle = col;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  };
  blob(30, 70, 90, 26, colors.ionCyan, 0.9);
  blob(160, 40, 60, 80, colors.ceramic, 1);
  blob(260, 80, 110, 20, colors.pulseMagenta, 0.85);
  blob(400, 60, 50, 60, colors.sodiumAmber, 0.8);
  blob(0, 0, 512, 30, colors.hazeLilac, 0.35);
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  envCache = t;
  return t;
}

/** Soft contact shadow under the tyre. */
function contactShadow() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(0,0,0,0.85)");
  g.addColorStop(0.3, "rgba(0,0,0,0.5)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** VU meter strip: 16 LED segments driven by a level 0..1. */
class VuScreen {
  readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private peak = 0;
  constructor() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 40;
    this.ctx = c.getContext("2d")!;
    this.texture = new THREE.CanvasTexture(c);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false;
  }
  draw(level: number, dt: number) {
    const ctx = this.ctx;
    this.peak = Math.max(level, this.peak - dt * 0.6);
    ctx.fillStyle = "#050608";
    ctx.fillRect(0, 0, 256, 40);
    const n = 16;
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      const col = f > 0.85 ? colors.pulseMagenta : f > 0.62 ? colors.sodiumAmber : colors.ionCyan;
      const on = f <= level;
      const pk = Math.abs(f - this.peak) < 0.5 / n;
      ctx.globalAlpha = on || pk ? 1 : 0.12;
      ctx.fillStyle = col;
      ctx.fillRect(10 + i * 15, 9, 11, 22);
    }
    ctx.globalAlpha = 1;
    this.texture.needsUpdate = true;
  }
}

type Spring = { x: number; v: number };
const spring = (s: Spring, target: number, k: number, d: number, force: number, dt: number) => {
  s.v += (k * (target - s.x) - d * s.v + force) * dt;
  s.x += s.v * dt;
  return s.x;
};

/** Something the Probe holds: parented to a hand (0 = its right, glTF hand_L; 1 = its left). */
export type Held = { hand: 0 | 1; object: THREE.Object3D; position?: [number, number, number]; rotation?: [number, number, number] };


function attachHeld(held: Held | undefined, hand: THREE.Object3D | undefined) {
  if (!held || !hand) return;
  const o = held.object;
  if (held.position) o.position.set(...held.position);
  if (held.rotation) o.rotation.set(...held.rotation);
  hand.add(o);
  return () => {
    hand.remove(o);
  };
}
/**
 * Self-assembly adds its offset on top of whatever the frame loop already set this frame.
 * LIVE: which position axes the loop rewrites per node (the rest come from the rest pose).
 * TURNED: nodes whose rotation the loop rewrites (assembly spins them on top).
 */
const LIVE: Record<string, [boolean, boolean, boolean]> = {
  head: [true, true, true],
  hand_L: [true, true, true],
  hand_R: [true, true, true],
  wheel_susp: [false, true, false],
  fader: [false, false, true],
};
const TURNED = new Set(["head", "hand_L", "hand_R", "antenna", "bow", "knob_L", "knob_R", "wheel"]);
const SPIN_AXIS = { up: new THREE.Vector3(0, 1, 0), front: new THREE.Vector3(0, 0, 1), side: new THREE.Vector3(1, 0, 0) };

export function BotModel({
  drive,
  reducedMotion = false,
  held,
  awake = false,
  env,
  envIntensity = 0.9,
  shadows = false,
  ghost,
  live,
  prime,
}: {
  drive: { current: BotDrive };
  reducedMotion?: boolean;
  /** something in its hand */
  held?: Held;
  /** start powered on (no boot animation) */
  awake?: boolean;
  /** reflections for the shell (default: the night city) */
  env?: THREE.Texture;
  envIntensity?: number;
  /** cast and receive real shadows (the loader scenes) */
  shadows?: boolean;
  /** see-through lattice when the camera gets close (the city Probe) */
  ghost?: Ghost;
  /** animate only while this says so (a second Lyra in a scene that is not always drawn) */
  live?: () => boolean;
  /** draw her jets dark so their shaders compile (default: while the loader warms the city) */
  prime?: () => boolean;
}) {
  const gltf = useLoader(GLTFLoader, PROBE_URL, withMeshopt);
  const outerRef = useRef<THREE.Group>(null);
  const tiltRef = useRef<THREE.Group>(null);
  const modelRef = useRef<THREE.Group>(null);
  const floorRef = useRef<THREE.Mesh>(null);
  const lightRef = useRef<THREE.PointLight>(null);

  const face = useMemo(() => new FaceScreen(), []);
  const vu = useMemo(() => new VuScreen(), []);

  const rig = useMemo(() => {
    const scene = gltf.scene.clone(true);
    scene.updateMatrixWorld(true);
    const envTex = env ?? cityEnv();
    const get = (n: string) => scene.getObjectByName(n) ?? null;
    const wrap = <T extends THREE.Material>(m: T) => (ghost ? ghost.wrap(m) : m);

    // per-instance materials: reflections on the shell, our own emissive controls
    const emissive: Record<string, THREE.MeshStandardMaterial[]> = {};
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = wrap((m.material as THREE.MeshStandardMaterial).clone());
      if (mat.emissiveIntensity > 0.01 && mat.emissive.getHex() !== 0) {
        (emissive[o.name] ??= []).push(mat);
      } else {
        mat.envMap = envTex;
        mat.envMapIntensity = envIntensity;
      }
      m.material = mat;
      m.castShadow = shadows;
      m.receiveShadow = shadows;
    });
    const emit = (name: string) => emissive[name]?.[0] ?? null;

    const screen = get("face_screen") as THREE.Mesh | null;
    if (screen) screen.material = wrap(new THREE.MeshBasicMaterial({ map: face.texture, color: new THREE.Color().setScalar(1.5) }));
    const vuMesh = get("vu_screen") as THREE.Mesh | null;
    if (vuMesh) vuMesh.material = wrap(new THREE.MeshBasicMaterial({ map: vu.texture, color: new THREE.Color().setScalar(1.6) }));

    // the patch cable is simulated (cable.ts); hide the static one from the model
    const staticCable = get("Probe__satin_pink") as THREE.Mesh | null;
    const headNode = get("head");
    const cable = new PatchCable(
      (staticCable?.material as THREE.Material) ?? new THREE.MeshStandardMaterial({ color: colors.petalPink }),
      headNode ? new THREE.Matrix4().compose(headNode.position, headNode.quaternion, headNode.scale) : null,
    );
    if (staticCable) staticCable.visible = false;

    // the woofer cone pumps along the cabinet's front axis, expressed in its parent's frame
    const cone = get("woofer_cone");
    let coneAxis = new THREE.Vector3(0, 0, 1);
    if (cone?.parent) {
      const inv = new THREE.Matrix4().copy(cone.parent.matrixWorld).invert();
      coneAxis = new THREE.Vector3(0, 0, 1).transformDirection(inv);
    }

    const base = (o: THREE.Object3D | null) => (o ? { o, p: o.position.clone(), q: o.quaternion.clone() } : null);
    return {
      scene,
      probeNode: get("Probe") ?? scene,
      cable,
      body: base(get("body")),
      head: base(get("head")),
      antenna: base(get("antenna")),
      bow: base(get("bow")),
      fader: base(get("fader")),
      knobL: base(get("knob_L")),
      knobR: base(get("knob_R")),
      cone: base(cone),
      coneAxis,
      handL: base(get("hand_L")), // the Probe's right hand (glTF +X is its left)
      handR: base(get("hand_R")),
      wheel: base(get("wheel")),
      susp: base(get("wheel_susp")),
      springs: [base(get("spring_L")), base(get("spring_R"))],
      // self-assembly (loader): each part's nodes with their rest pose
      parts: ASSEMBLY.map((part) => ({
        part,
        nodes: part.nodes.map((n) => base(get(n))).filter((x) => x !== null),
        spinNode: part.spinNode ? base(get(part.spinNode)) : null,
      })),
      plugs: [get("jack_plug"), get("head_jack")].filter((x): x is THREE.Object3D => x !== null),
      leds: {
        woofer: emit("woofer__led_pink"),
        earL: emit("ear_L__led_pink"),
        earR: emit("ear_R__led_pink"),
        antenna: emit("antenna_plug__led_amber"),
        status: [emit("head__led_cyan"), emit("head__led_amber"), emit("head__led_pink")],
        cuffs: [emit("hand_L__led_cyan"), emit("hand_R__led_cyan")],
        rim: emit("wheel__led_cyan"),
        head: emit("wheel_fork__led_cyan"),
        tail: emit("wheel_fork__led_pink"),
      },
    };
  }, [gltf, face, vu, env, envIntensity, shadows, ghost]);

  // the callsign on her back (decal.ts)
  // It is not ghosted with the shell: the name stays on the hairline mesh while her shell
  // dissolves, then fades out with the mesh (DECAL_GHOST in decal.ts).
  const decal = useMemo(() => makeDecal(), []);
  useEffect(() => {
    const body = rig.body?.o;
    if (!body) return;
    body.add(decal.mesh);
    return () => {
      body.remove(decal.mesh);
    };
  }, [rig, decal]);
  useEffect(() => () => decal.dispose(), [decal]);

  // hand repulsors (the Loop line's lift)
  const jets = useMemo(() => new Repulsors(), []);
  useEffect(() => () => jets.dispose(), [jets]);

  // a held prop rides on the hand node
  useEffect(() => attachHeld(held, held?.hand === 0 ? rig.handL?.o : rig.handR?.o), [held, rig]);

  useEffect(
    () => () => {
      face.dispose();
      vu.texture.dispose();
      rig.cable.dispose();
    },
    [face, vu, rig],
  );

  const mats = useMemo(
    () => ({
      floor: new THREE.MeshBasicMaterial({
        map: contactShadow(),
        transparent: true,
        depthWrite: false,
      }),
    }),
    [],
  );

  const st = useRef({
    booted: awake,
    temp: null as Expression | null,
    tempT: 0,
    untilLand: false,
    idle: 0,
    wave: 0,
    spin: 0,
    gazeT: 0,
    wx: 0,
    wy: 0,
    headP: { x: 0, v: 0 } as Spring,
    headR: { x: 0, v: 0 } as Spring,
    antP: { x: 0, v: 0 } as Spring,
    antR: { x: 0, v: 0 } as Spring,
    bowP: { x: 0, v: 0 } as Spring,
    hands: [
      { x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, z: { x: 0, v: 0 } },
      { x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, z: { x: 0, v: 0 } },
    ],
    knob: [0, 0],
    blink: 1.6,
    greetT: 0,
    progIn: 7,
    lastVh: 0,
  });

  const tmpQ = useMemo(
    () => ({
      q: new THREE.Quaternion(),
      e: new THREE.Euler(),
      v: new THREE.Vector3(),
      m: new THREE.Matrix4(),
      toLocal: new THREE.Matrix4(),
    }),
    [],
  );

  useFrame((state, rawDt) => {
    if (live && !live()) return;
    const dt = Math.min(rawDt, 1 / 20);
    decal.fade(ghost ? ghost.amount.value : 0);
    const d = drive.current;
    const b = st.current;
    const t = state.clock.elapsedTime;
    const m = reducedMotion ? 0 : 1;

    // ---------------- events -> mood ----------------
    for (const ev of takeEvents(d)) {
      switch (ev) {
        case "wake":
          b.booted = true;
          face.boot();
          b.temp = "happy";
          b.tempT = 1.9;
          break;
        case "greet":
          b.booted = true;
          b.temp = "love";
          b.tempT = 2;
          b.wave = 2;
          b.greetT = 1.5; // then it says hello on the screen
          break;
        case "wave":
          b.wave = 2;
          b.temp = "happy";
          b.tempT = 2;
          break;
        case "hop":
          b.temp = "happy";
          b.untilLand = true;
          break;
        case "land":
          if (b.untilLand) {
            b.untilLand = false;
            b.tempT = 0.3;
          }
          break;
        case "hardLand":
          b.untilLand = false;
          b.temp = "squeeze";
          b.tempT = 0.5;
          break;
        case "bump":
          face.show({ program: "alert", dur: 0.7 });
          b.untilLand = false;
          b.temp = "dizzy";
          b.tempT = 1.7;
          break;
        case "boost":
          b.temp = "star";
          b.tempT = 0.95;
          break;
        case "spin":
          b.spin = 1;
          b.temp = "happy";
          b.tempT = 1.2;
          break;
      }
      b.idle = 0;
    }
    if (b.temp && !b.untilLand) {
      b.tempT -= dt;
      if (b.tempT <= 0) b.temp = null;
    }
    const active = d.speed > 0.6 || !d.grounded || Math.abs(d.turnRate) > 0.4;
    if (active) {
      if (b.idle > 11 && d.canSleep) {
        b.temp = "surprised";
        b.tempT = 0.7;
      }
      b.idle = 0;
    } else b.idle += dt;

    let expr: Expression = "neutral";
    if (!b.booted) expr = "off";
    else if (d.force) expr = d.force;
    else if (b.temp) expr = b.temp;
    else if (d.canSleep && b.idle > 24) expr = "sleep";
    else if (d.canSleep && b.idle > 12) expr = "sleepy";
    else if (d.boostFrac > 0.7) expr = "focus";
    const asleep = expr === "sleep";

    // gaze: into turns while moving, wandering when idle
    b.gazeT -= dt;
    if (b.gazeT <= 0) {
      b.gazeT = 1.2 + Math.random() * 2.6;
      const rest = Math.random() < 0.35;
      b.wx = rest ? 0 : (Math.random() - 0.5) * 1.3;
      b.wy = rest ? 0 : (Math.random() - 0.5) * 0.7;
    }
    const moving = d.speed > 1;
    const gaze = d.gaze ?? {
      x: clamp(d.turnRate * 0.35 + (moving ? 0 : b.wx * m), -1, 1),
      y: moving ? 0.05 : b.wy * m,
    };
    // ---------------- the music: an idle groove ----------------
    const beatPos = (t * BPM) / 60;
    const kick = Math.exp(-(beatPos % 1) * 7) * m * (b.booted ? 1 : 0); // no groove while powered off

    // ---------------- screen programs ----------------
    for (const c of takeCues(d)) {
      if (c.program === "off") face.clearPrograms();
      else face.show(c as ScreenCue & { program: ScreenProgram });
    }
    if (b.greetT > 0) {
      b.greetT -= dt;
      if (b.greetT <= 0) face.show({ program: "ticker", text: GREETING });
    }
    const drowsy = expr === "sleep" || expr === "sleepy" || expr === "off";
    // dozing off or moving drops the idle programs (a scene's own cues still play)
    if ((drowsy || active) && face.program && IDLE_SCREEN.has(face.program)) face.clearPrograms();
    if (!active && !drowsy && b.booted && !d.force && expr === "neutral" && !face.program) {
      b.progIn -= dt;
      if (b.progIn <= 0) {
        face.show(pickIdle());
        b.progIn = 9 + Math.random() * 10;
      }
    } else if (active) b.progIn = Math.max(b.progIn, 5);
    face.setBeat(kick);
    face.update(dt, t, expr, gaze, reducedMotion);
    const effort = clamp(Math.abs(d.accF) / 10 + d.speed / 22, 0, 1);
    vu.draw(clamp(0.18 + kick * 0.45 + effort * 0.35 + d.boostFrac * 0.2 + Math.random() * 0.06 * m, 0, 1), dt);

    // ---------------- lean over the wheel (pivots at the axle) ----------------
    if (b.spin > 0) b.spin = Math.max(0, b.spin - dt / 1.1);
    const spinA = b.spin > 0 ? (1 - Math.cos((1 - b.spin) * Math.PI)) * Math.PI : 0;
    tiltRef.current?.rotation.set(d.roll, spinA, -d.pitch, "YXZ");
    // the body bounces on its springs to the beat; the tyre stays on the floor
    const groove = d.grounded ? kick * 0.007 * m * (asleep ? 0.3 : 1) : 0;
    modelRef.current?.position.setY(AXLE_DROP - groove);
    const travel = clamp(d.squash + groove, -0.022, 0.014);
    if (rig.susp) rig.susp.o.position.setY(rig.susp.p.y + travel);
    rig.springs.forEach((sp) => sp?.o.scale.setY(clamp(1 - travel / 0.062, 0.6, 1.4)));
    // the tyre rolls with the ground; leaning turns the fork around it, so take that off
    if (rig.wheel) {
      tmpQ.e.set(d.wheel - d.pitch, 0, 0);
      rig.wheel.o.quaternion.copy(rig.wheel.q).multiply(tmpQ.q.setFromEuler(tmpQ.e));
    }

    // ---------------- secondary motion (springs driven by acceleration) ----------------
    const aF = d.accF;
    const aR = d.accR;
    const nod = asleep ? 0.2 : expr === "sleepy" ? 0.1 : 0;
    const headUp = spring(b.headP, -nod, 70, 8, aF * 0.55 + kick * 1.2, dt);
    const headTilt = spring(b.headR, expr === "curious" ? 0.18 : 0, 70, 8, -aR * 0.5 + d.turnRate * 0.25, dt);
    if (rig.head) {
      const ph = d.pose.head;
      tmpQ.e.set(-headUp + gaze.y * -0.12 + ph.pitch, -gaze.x * 0.32 + ph.yaw, headTilt + ph.roll, "YXZ");
      rig.head.o.quaternion.copy(rig.head.q).multiply(tmpQ.q.setFromEuler(tmpQ.e));
      rig.head.o.position.copy(rig.head.p);
      rig.head.o.position.setY(rig.head.p.y + kick * 0.004 + Math.sin(t * 1.9 - 0.8) * 0.006 * m);
      rig.head.o.updateMatrix();
    }
    const antBack = spring(b.antP, 0, 38, 2.6, aF * 1.6 + d.vh * (d.grounded ? 0 : 0.9) + kick * 2, dt);
    const antSide = spring(b.antR, 0, 38, 2.6, -aR * 1.6 + d.turnRate * 1.2, dt);
    if (rig.antenna) {
      tmpQ.e.set(-clamp(antBack, -0.7, 0.7) * 0.6, 0, -clamp(antSide, -0.7, 0.7) * 0.6);
      rig.antenna.o.quaternion.copy(rig.antenna.q).multiply(tmpQ.q.setFromEuler(tmpQ.e));
    }
    const bowW = spring(b.bowP, 0, 60, 3, aF * 0.8 - aR * 0.6 + kick, dt);
    if (rig.bow) {
      tmpQ.e.set(clamp(bowW, -0.5, 0.5) * 0.5, 0, clamp(bowW, -0.5, 0.5) * 0.3);
      rig.bow.o.quaternion.copy(rig.bow.q).multiply(tmpQ.q.setFromEuler(tmpQ.e));
    }

    // woofer: pumps with the groove, harder under load
    if (rig.cone) {
      rig.cone.o.position.copy(rig.cone.p).addScaledVector(rig.coneAxis, (kick * 0.006 + effort * 0.002) * m);
    }
    // knobs track speed and effort; the fader rides with boost
    b.knob[0] += d.speed * dt * 0.35;
    b.knob[1] += (effort - 0.2) * dt * 2;
    rig.knobL?.o.rotation.set(0, b.knob[0], 0);
    rig.knobR?.o.rotation.set(0, b.knob[1], 0);
    rig.fader?.o.position.setZ(rig.fader.p.z + (d.boostFrac - 0.45) * 0.08);

    // hands: float on springs, brace forward to brake, fling out to balance, wave hello
    if (b.wave > 0) b.wave = Math.max(0, b.wave - dt);
    const wv = b.wave > 0 ? Math.min(1, b.wave / 0.35, (2 - b.wave) / 0.3) : 0;
    [rig.handL, rig.handR].forEach((hd, i) => {
      if (!hd) return;
      const h = b.hands[i];
      const brace = d.brake;
      const fl = d.flail;
      const waving = i === 0 ? wv : 0; // glTF hand_L is the Probe's right hand
      const side = i === 0 ? -1 : 1; // outward along glTF X (hand_L sits at -X)
      // counter-balance: the hands swing against the lean, like arms on a tightrope
      const counter = clamp(-d.roll * side * 0.12, -0.05, 0.05);
      const hp = d.pose.hands[i];
      // a scene can place the hand (bot frame: x forward, y up, z right -> glTF -z, y, x)
      const tx = hp ? -hp.z : side * (0.012 * Math.sin(t * 1.7 + i) * m + fl * 0.07 + waving * 0.04);
      const ty = hp ? hp.y : Math.sin(t * 1.9 + i * 1.3) * 0.014 * m + fl * 0.06 + counter - brace * 0.03 + waving * 0.34;
      const tz = hp ? hp.x : brace * 0.08 + waving * 0.05 - clamp(d.pitch, -0.4, 0.4) * 0.08;
      const k = hp ? 220 : 90;
      const c = hp ? 22 : 11;
      // inertia: the hands lag behind the body's acceleration
      const x = spring(h.x, tx, k, c, aR * 0.012, dt);
      const y = spring(h.y, ty, k, c, -d.vh * 0.05 * (d.grounded ? 0 : 1), dt);
      const z = spring(h.z, tz, k, c, -aF * 0.015, dt);
      hd.o.position.set(hd.p.x + x, hd.p.y + y, hd.p.z + z);
      const flap = fl * Math.sin(t * 13 + i * 2.1) * 0.5 * m;
      if (hp) tmpQ.e.set(hp.rx ?? 0, hp.ry ?? 0, hp.rz ?? 0);
      else tmpQ.e.set(-brace * 0.9 + waving * -1.2, 0, side * flap + waving * Math.sin(t * 15) * 0.55 * m);
      hd.o.quaternion.copy(hd.q).multiply(tmpQ.q.setFromEuler(tmpQ.e));
    });

    // LEDs
    const L = rig.leds;
    const on = b.booted ? 1 : 0.06; // powered off: only a faint standby glow
    put(L.woofer, { emissiveIntensity: (2 + kick * 10) * on });
    const breathe = 3 + Math.sin(t * 2.2) * 1.5 * m;
    put(L.earL, { emissiveIntensity: breathe * on });
    put(L.earR, { emissiveIntensity: breathe * on });
    put(L.antenna, { emissiveIntensity: (t % 1.6 < 0.14 ? 12 : 2) * (b.booted ? 1 : 0.2) });
    L.status.forEach((s, i) => {
      put(s, { emissiveIntensity: (Math.sin(t * (1.3 + i * 0.7) + i * 2) > 0.2 ? 7 : 1) * on });
    });
    L.cuffs.forEach((c, i) => {
      put(c, { emissiveIntensity: (2 + d.flail * 6 + d.brake * 3 + (i === 0 ? wv * 4 : 0)) * on });
    });
    put(L.rim, { emissiveIntensity: (0.5 + Math.min(d.speed, 20) * 0.05 + kick * 0.5) * on });
    put(L.head, { emissiveIntensity: 4 * on });
    put(L.tail, { emissiveIntensity: (2.5 + d.brake * 12) * on });

    // contact shadow on the floor, softer and wider in the air; rim LED spill
    const air = Math.max(0, d.altitude - (AXLE_DROP + 0.167));
    if (floorRef.current) {
      floorRef.current.position.y = -d.altitude + 0.012;
      floorRef.current.scale.setScalar(1 + air * 1.6);
      put(mats.floor, { opacity: clamp(0.85 - air * 1.4, 0.15, 0.85) });
    }
    if (lightRef.current) lightRef.current.intensity = (0.15 + Math.min(d.speed, 20) * 0.01) * on + d.thrust * 3.5;

    // ---------------- self-assembly: parts fly in from the dark and snap home ----------------
    const asm = d.pose.assemble;
    if (asm !== null) {
      for (const { part, nodes, spinNode } of rig.parts) {
        const { along: k, lift } = partOffset(part, asm);
        const [fx, fy, fz] = part.from;
        tmpQ.q.setFromAxisAngle(SPIN_AXIS[part.axis ?? "up"], (part.spin ?? 0) * k);
        for (const nd of nodes) {
          if (!nd) continue;
          const o = nd.o;
          const name = o.name;
          // start from this frame's animated pose where there is one, else from rest
          const live = LIVE[name];
          const bx = live?.[0] ? o.position.x : nd.p.x;
          const by = live?.[1] ? o.position.y : nd.p.y;
          const bz = live?.[2] ? o.position.z : nd.p.z;
          // bot frame -> glTF: x = -right, y = up, z = forward
          o.position.set(bx - fz * k, by + fy * k + lift, bz + fx * k);
          if (!spinNode) {
            if (TURNED.has(name)) o.quaternion.multiply(tmpQ.q);
            else o.quaternion.copy(nd.q).multiply(tmpQ.q);
          }
          put(o, { visible: asm > part.window[0] }); // strictly, so nothing waits in the air at 0
        }
        if (spinNode) {
          const s = spinNode.o;
          if (TURNED.has(s.name)) s.quaternion.multiply(tmpQ.q);
          else s.quaternion.copy(spinNode.q).multiply(tmpQ.q);
        }
      }
      for (const pl of rig.plugs) put(pl, { visible: asm >= CABLE_AT });
      put(rig.cable.mesh, { visible: asm >= CABLE_AT });
    } else if (!rig.cable.mesh.visible) {
      put(rig.cable.mesh, { visible: true });
      for (const pl of rig.plugs) put(pl, { visible: true });
      for (const { nodes } of rig.parts) for (const nd of nodes) if (nd) put(nd.o, { visible: true });
    }

    // ---------------- the patch cable swings with everything above ----------------
    const outer = outerRef.current;
    if (outer) {
      outer.updateWorldMatrix(true, true);
      tmpQ.toLocal.copy(outer.matrixWorld).invert().multiply(rig.probeNode.matrixWorld);
      // the frame's vertical acceleration: launches pull the wire down, free fall lets it float
      const accUp = (d.vh - b.lastVh) / Math.max(dt, 1e-3);
      rig.cable.update(
        dt,
        rig.head ? rig.head.o.matrix : null,
        tmpQ.toLocal,
        { accF: d.accF, accUp: clamp(accUp, -40, 40), accR: d.accR, turn: d.turnRate },
        reducedMotion,
      );
    }
    b.lastVh = d.vh;
    if (outer) {
      // while the loader warms the city's shaders the jets are drawn dark, so they compile then
      const stage = useLoad.getState().stage;
      const priming = prime ? prime() : stage === "scene" || stage === "outro" || stage === "handover";
      jets.update([rig.handL?.o, rig.handR?.o], outer, d.thrust, t, d.thrustAim, priming, d.nozzles);
    }
  });

  return (
    <group ref={outerRef}>
      <primitive object={rig.cable.mesh} castShadow={shadows} />
      <primitive object={jets.group} />
      <group ref={tiltRef} position={[0, -AXLE_DROP, 0]}>
        <group ref={modelRef} position={[0, AXLE_DROP, 0]}>
          <group rotation={[0, Math.PI / 2, 0]}>
            <primitive object={rig.scene} />
          </group>
        </group>
      </group>
      <mesh ref={floorRef} material={mats.floor} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.6, 0]}>
        <planeGeometry args={[0.7, 0.7]} />
      </mesh>
      <pointLight ref={lightRef} color={colors.ionCyan} intensity={0.6} distance={2.2} decay={2} position={[0, -0.45, 0]} />
    </group>
  );
}
