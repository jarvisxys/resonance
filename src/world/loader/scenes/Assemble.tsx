"use client";

import { useMemo } from "react";
import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { ASSEMBLY, CABLE_AT } from "../../bot/assembly";
import { makeDrive, pushEvent } from "../../bot/drive";
import { REST } from "../../bot/wheel";
import { setStage } from "../../load";
import { inCone, makeBeam, makeDust, makeFloor, makeSparks } from "../fx";
import { buildProps, SceneView, useProps, type Director, type Tick } from "../scene";
import { clamp01, damp, darkEnv, loaderStage, put, smooth } from "../stage";

// Scene 1, "assembly bay": a single work lamp over an empty turntable. As the city
// loads, the Probe builds itself bottom-up, part by part, out of the dark: the tyre
// drops and bounces, the fork, the springs, the cabinet, then its woofer, VU meter and
// knobs, the hands, the head, its face screen, headphones, fader, antenna, bow and last
// the patch cable. Every part clunks home with sparks sized to it (bot/assembly.ts has
// the order and timing). At 100% its face boots up, the table stops facing you, it waves.

const URL = "/models/loader-assembly.glb";
const TABLE_TOP = 0.11;
const TABLE_R = 0.52;
const LAMP_Y = 2.62; // hung higher than modelled, so the light falls off more gently down the bot
const LAMP = new THREE.Vector3(0, LAMP_Y + 0.02, -0.05);
const FOG = new THREE.Fog("#020203", 3.6, 9.5);
const TAU = Math.PI * 2;
/** what each size of part does when it lands */
const CLUNK = {
  big: { sparks: 34, speed: 2.6, flash: 3, ring: 1, shake: 1, wobble: 0.9 },
  small: { sparks: 14, speed: 1.8, flash: 1.4, ring: 0.6, shake: 0.35, wobble: 0.3 },
  tiny: { sparks: 6, speed: 1.2, flash: 0.6, ring: 0.25, shake: 0.12, wobble: 0.08 },
} as const;

type Spring = { x: number; v: number };
const stepSpring = (s: Spring, k: number, c: number, dt: number) => {
  s.v += (-k * s.x - c * s.v) * dt;
  s.x += s.v * dt;
  return s.x;
};

class AssembleDirector implements Director {
  readonly root = new THREE.Group();
  readonly drive = { current: makeDrive() };
  readonly env = darkEnv([
    [0.25, 0.04, 110, "#ffdcb4", 1],
    [0.62, 0.62, 70, colors.ionCyan, 0.18],
    [0.9, 0.5, 60, colors.hazeLilac, 0.12],
  ]);
  readonly awake = false;

  // decay 1: softer falloff than physical, so the plinth reads without burning the head
  private key = new THREE.SpotLight("#ffe3c4", 7, 0, 0.5, 0.75, 1);
  private beam = makeBeam({ radius: 1.15, length: 2.75, color: "#ffe6c8", intensity: 0.16 });
  private dust = makeDust({ count: 260, min: [-1.2, 0.12, -1.2], max: [1.2, 2.5, 1.2] });
  private sparks = makeSparks({
    count: 220,
    floorAt: (x, z) => (x * x + z * z < TABLE_R * TABLE_R ? TABLE_TOP : 0),
  });
  private flash = new THREE.PointLight("#ffb069", 0, 1.6, 2);
  private back = new THREE.PointLight(colors.hazeLilac, 2.2, 5, 2);
  private front = new THREE.PointLight("#e9e2f2", 3.2, 8, 2);
  private fill = new THREE.HemisphereLight("#2a2838", "#000000", 0.12);
  private floor = makeFloor();
  private table: THREE.Object3D;
  private rings: (THREE.MeshStandardMaterial | null)[];
  private edge: THREE.MeshStandardMaterial | null;
  private bulb: THREE.MeshStandardMaterial | null;

  private angle = 0.9;
  private asm = 0;
  private snapped = new Set<number>();
  private cableIn = false;
  private ringKick = 0;
  private shake = 0;
  private wob: Spring = { x: 0, v: 0 };
  private wobR: Spring = { x: 0, v: 0 };
  private outroT = -1;
  private woke = false;
  private waved = false;
  private camPos = new THREE.Vector3(2.2, 1.5, 2.6);
  private camLook = new THREE.Vector3(0, 0.8, 0);
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private axis = new THREE.Vector3(0, -1, 0);

  constructor(src: THREE.Object3D) {
    const props = buildProps(src);
    this.root.add(props.root, this.floor.mesh, this.beam.mesh, this.dust.mesh, this.sparks.mesh);
    this.table = props.get("asm_turntable");
    this.rings = [props.mat("asm_ring_0"), props.mat("asm_ring_1")];
    this.edge = props.mat("asm_edge_led");
    this.bulb = props.mat("asm_bulb");
    put(this.bulb, { emissiveIntensity: 9 });
    props.get("asm_lamp").position.y = LAMP_Y;
    // the bay's paint is near-black in the model; lift it so the light pool reads
    for (const n of ["assembly__paint_grey", "asm_turntable__metal_dark", "asm_cart__paint_grey"]) {
      const m = props.mat(n);
      if (m) m.color.multiplyScalar(n.includes("metal") ? 2.5 : 2.6);
    }

    // the work lamp: one warm, soft-edged key with real shadows
    const k = this.key;
    k.position.copy(LAMP);
    k.target.position.set(0, 0.3, 0);
    k.castShadow = true;
    k.shadow.mapSize.set(1024, 1024);
    k.shadow.radius = 5;
    k.shadow.bias = -0.0004;
    k.shadow.normalBias = 0.012;
    k.shadow.camera.near = 0.3;
    k.shadow.camera.far = 4;
    this.root.add(k, k.target);
    this.beam.aim(LAMP, this.v.set(0, 0, 0));

    // a cool kicker behind, so the silhouette separates from the dark
    this.back.position.set(-0.6, 1.7, -1.7);
    // a faint, cool bounce from the camera side so the face never goes fully black
    this.front.position.set(1.5, 1.9, 2.4);
    this.flash.position.set(0, 1, 0);
    this.root.add(this.back, this.front, this.flash, this.fill);
  }

  update({ dt, t, shown, stage, still, camera, bot }: Tick) {
    const d = this.drive.current;
    const scene = loaderStage.scene;
    if (scene.fog !== FOG) scene.fog = FOG;

    // ---- assembly progress follows the counter ----
    const target = stage === "scene" || stage === "boot" ? clamp01((shown - 0.32) / 0.64) : 1;
    this.asm = Math.max(this.asm, damp(this.asm, target, 4, dt));
    if (stage !== "scene" && stage !== "boot") this.asm = Math.min(1, this.asm + dt * 0.6);
    const asm = this.asm;
    d.pose.assemble = asm >= 1 && this.woke ? null : asm;

    // ---- the turntable turns while it builds, then stops facing you ----
    if (this.outroT < 0) this.angle += dt * 0.42 * (still ? 0 : 1);
    else {
      const front = Math.ceil(this.angle / TAU - 0.08) * TAU;
      this.angle = damp(this.angle, front, 2.6, dt);
    }
    this.table.rotation.y = this.angle;

    // the bot rides the table: origin on the disc, facing +Z at angle 0
    bot.position.set(0, TABLE_TOP + REST, 0);
    bot.rotation.set(0, -Math.PI / 2 + this.angle, 0);
    bot.updateMatrixWorld();

    // ---- every part clunks home with sparks, a flash and a wobble ----
    ASSEMBLY.forEach((part, i) => {
      if (this.snapped.has(i) || asm < part.window[1]) return;
      this.snapped.add(i);
      // sparks fly from the joint: the part's node (already home this frame), nudged
      const node = bot.getObjectByName(part.nodes[0]);
      const at = node ? node.getWorldPosition(this.v) : bot.getWorldPosition(this.v);
      if (part.spark) at.add(this.w.set(...part.spark).applyQuaternion(bot.quaternion));
      const out = this.w.copy(at).setY(at.y * 0.2).normalize();
      const s = CLUNK[part.size];
      this.sparks.burst(at, s.sparks, s.speed, out);
      this.flash.position.copy(at).addScaledVector(out, 0.15);
      this.flash.intensity = Math.max(this.flash.intensity, s.flash);
      this.ringKick = Math.max(this.ringKick, s.ring);
      this.shake = Math.max(this.shake, s.shake);
      this.wob.v += (Math.random() < 0.5 ? -1 : 1) * s.wobble;
      this.wobR.v += (Math.random() - 0.5) * s.wobble;
    });
    if (!this.cableIn && asm >= CABLE_AT) {
      this.cableIn = true;
      const at = bot.localToWorld(this.v.set(-0.2, 0.32, 0));
      this.sparks.burst(at, 12, 1.4);
      this.flash.position.copy(at);
      this.flash.intensity = 2;
    }
    this.flash.intensity = Math.max(0, this.flash.intensity - dt * 22);
    this.ringKick = Math.max(0, this.ringKick - dt * 2.5);
    this.shake = Math.max(0, this.shake - dt * 4);
    d.pitch = stepSpring(this.wob, 70, 5, dt) * 0.12;
    d.roll = stepSpring(this.wobR, 70, 6, dt) * 0.1;

    // ---- the ending: power on, wave, hand over ----
    if (stage === "outro" || stage === "handover") {
      if (this.outroT < 0) this.outroT = 0;
      this.outroT += dt;
      if (!this.woke && this.outroT > 0.55 && asm >= 1) {
        this.woke = true;
        pushEvent(d, "wake");
        this.ringKick = 1;
      }
      if (!this.waved && this.outroT > 1.75) {
        this.waved = true;
        pushEvent(d, "wave");
      }
      if (stage === "outro" && this.outroT > 3.3) setStage("handover");
    }

    // ---- lights ----
    const beat = Math.exp(-((t * 112) / 60 % 1) * 6) * (this.woke ? 1 : 0);
    this.rings.forEach((m, i) => put(m, { emissiveIntensity: 0.45 + this.ringKick * 2.2 + beat * (i ? 0.6 : 0.3) }));
    put(this.edge, { emissiveIntensity: 0.4 + asm * 1.2 + this.ringKick * 1.2 });
    this.sparks.update(dt);
    this.dust.update(dt, t, (p) => inCone(p, LAMP, this.axis, 0.42, 2.9) * 1.6, still);

    // ---- camera: a slow orbit that ends on the face ----
    const o = this.outroT < 0 ? 0 : smooth(0.5, 3.1, this.outroT);
    const th = 0.6 - asm * 0.34 + (still ? 0 : Math.sin(t * 0.23) * 0.04);
    const r = 4.6 - asm * 0.7;
    const orbit = this.v.set(Math.sin(th) * r, 1.6 - asm * 0.2, Math.cos(th) * r);
    const close = this.w.set(0.2, 1.17, 1.22);
    const want = orbit.lerp(close, o);
    this.camPos.lerp(want, 1 - Math.exp(-(still ? 30 : 2.4) * dt));
    const look = this.w.set(0, 0.5 + asm * 0.12, 0).lerp(this.v.set(0, 1.02, 0.05), o);
    this.camLook.lerp(look, 1 - Math.exp(-(still ? 30 : 3) * dt));
    camera.position.copy(this.camPos);
    if (this.shake > 0 && !still) {
      camera.position.x += (Math.random() - 0.5) * 0.012 * this.shake;
      camera.position.y += (Math.random() - 0.5) * 0.012 * this.shake;
    }
    camera.lookAt(this.camLook);
  }

  dispose() {
    this.beam.dispose();
    this.dust.dispose();
    this.sparks.dispose();
    this.floor.dispose();
    this.env.dispose();
    this.key.shadow.dispose();
    if (loaderStage.scene.fog === FOG) loaderStage.scene.fog = null;
  }
}

export function Assemble({ reducedMotion }: { reducedMotion: boolean }) {
  const src = useProps(URL);
  const director = useMemo(() => new AssembleDirector(src), [src]);
  return <SceneView director={director} reducedMotion={reducedMotion} />;
}
