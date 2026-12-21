"use client";

import { useMemo } from "react";
import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import type { Held } from "../../bot/BotModel";
import { makeDrive, pushCue, pushEvent, type HandPose } from "../../bot/drive";
import { WheelBody, writeDrive, type Collider } from "../../bot/wheel";
import { setStage } from "../../load";
import { inCone, makeBeam, makeDust, makeSparks } from "../fx";
import { buildProps, SceneView, useProps, type Director, type Tick } from "../scene";
import { clamp, clamp01, damp, darkEnv, loaderStage, put, smooth } from "../stage";

// Scene 4, "lights out": a pitch-dark backroom, and the Probe with a flashlight. It
// rolls in, sweeping the beam over flight cases, a shelf of spares, a poster, the
// speaker stack, while the city loads. Near the end the beam lands on the breaker
// box: "!". It rolls over, and at 100% reaches up and throws the big lever; the
// ceiling tubes stutter on, it clicks the torch off and turns round to say hi.

const URL = "/models/loader-torch.glb";
const FOG = new THREE.Fog("#020203", 4.5, 12);
const SPOT = { x: 1.0, z: -1.2 }; // where it stands to throw the lever (facing -Z)
const VIA = { x: 0.5, z: -0.95 }; // round the crates on the way there
/** The room's walls and the breaker wall, as limits on the wheel (m). */
const ROOM = { minX: -2.25, maxX: 2.25, minZ: -1.28, maxZ: 2.4 };
const LEVER_ON = -2.45;
const LEVER_ARM = 0.27;
const PIVOT = new THREE.Vector3(1.395, 1.15, -1.62);
const BOX = new THREE.Vector3(1.15, 1.18, -1.55);
const TUBES = [-1.3, 0, 1.3];
const TUBE_CD = 4.6; // each ceiling tube's light once on
const ROOM_FILL = 0.06; // ambient fill added per lit tube (the end close-up blows out above ~0.08)
/** torchlight bouncing off whatever it hits, back onto the Probe: fills its face and hands
 *  in the dark (strongest when the wall is close, as at the breaker box) */
const BOUNCE = { color: "#ffe4c4", intensity: 0.9, distance: 2.4, pull: 0.3 };

type V3 = [number, number, number];
/** Search stops: where to stand and what to shine the torch on. */
const SEARCH: { at: [number, number]; looks: V3[] }[] = [
  { at: [-0.45, 0.95], looks: [[-1.05, 0.45, 0.45], [-1.55, 0.95, -1.4]] },
  { at: [0.05, -0.2], looks: [[-0.15, 1.5, -1.68], [-0.55, 0.3, -1.25]] },
  { at: [0.35, 0.55], looks: [[2.0, 0.95, -1.05], [1.35, 0.45, -0.15]] },
];
const ROUTE = [0, 1, 2, 1, 0, 1, 2];
const LOOK_S = 1.15; // s the beam rests on each thing it looks at
const DRIVE_MAG = 0.13; // stick input while rolling (x 9 m/s walk speed)
const ARRIVE_R = 0.22; // m: let go of the throttle this close to a stop

/** When each tube is lit, s after the lever (on, off, on, ... then stays on). */
const FLICKER = [
  [0.0, 0.07, 0.16, 0.2, 0.42, 0.5, 0.62],
  [0.1, 0.14, 0.3, 0.36, 0.7],
  [0.05, 0.09, 0.24, 0.33, 0.5, 0.56, 0.82],
];
const tubeOn = (i: number, s: number) => {
  const f = FLICKER[i];
  if (s < f[0]) return false;
  let on = false;
  for (const at of f) if (s >= at) on = !on;
  return on;
};

type Phase = "search" | "found" | "go" | "wait" | "pull" | "lights" | "turn";

const walls: Collider = (b) => {
  if (b.z < ROOM.minZ) return { nx: 0, nz: 1 };
  if (b.z > ROOM.maxZ) return { nx: 0, nz: -1 };
  if (b.s < ROOM.minX) return { nx: 1, nz: 0 };
  if (b.s > ROOM.maxX) return { nx: -1, nz: 0 };
  return null;
};

class TorchDirector implements Director {
  readonly root = new THREE.Group();
  readonly drive = { current: makeDrive() };
  readonly env = darkEnv([
    [0.5, 0.05, 140, "#dfeeff", 0.25],
    [0.2, 0.45, 60, colors.ionCyan, 0.12],
  ]);
  readonly awake = true;
  readonly held: Held;

  private body = new WheelBody((e) => pushEvent(this.drive.current, e));
  private input = { moveX: 0, moveY: 0, boost: false, hop: false, camYaw: 0 };
  private torch: THREE.Object3D;
  private lens: THREE.Object3D;
  private lensMat: THREE.MeshStandardMaterial | null;
  private spot = new THREE.SpotLight("#fff1dc", 14, 9, 0.34, 0.45, 2);
  private beam = makeBeam({ radius: 0.62, length: 3.3, color: "#fff0dc", intensity: 0.16 });
  private dust = makeDust({ count: 360, min: [-2.4, 0.08, -1.6], max: [2.4, 2.7, 2.2] });
  private sparks = makeSparks({ count: 90 });
  private faceGlow = new THREE.PointLight("#9fe9f5", 0.2, 1.6, 2);
  private tubeLights = TUBES.map((x) => {
    const l = new THREE.PointLight("#e9f3ff", 0, 0, 1.1);
    l.position.set(x, 2.72, -0.4);
    return l;
  });
  private hemi = new THREE.HemisphereLight("#c9d6ee", "#1a1712", 0.012);
  private bounce = new THREE.PointLight(BOUNCE.color, 0, BOUNCE.distance, 2);
  private tubes: (THREE.MeshStandardMaterial | null)[];
  private lever: THREE.Object3D;

  private arrivedAt = NaN;
  private viaDone = false;
  private phase: Phase = "search";
  private phaseT = 0;
  private route = 0;
  private look = -1; // -1 = driving; 0/1 = shining on that look
  private lookT = 0;
  private aim = new THREE.Vector3(-0.8, 0.3, 0.6);
  private aimWant = new THREE.Vector3();
  private torchOn = 1;
  private leverA = 0;
  private outro = false;
  private sparked = false;
  private greeted = false;
  private shake = 0;
  private hands: [HandPose, HandPose] = [
    { x: 0, y: 0, z: 0 },
    { x: 0.1, y: 0.05, z: 0.12 },
  ];
  private p = 0;
  private camPos = new THREE.Vector3(2.7, 1.65, 3.1);
  private camLook = new THREE.Vector3(-0.3, 0.6, 0);
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private u = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private lensPos = new THREE.Vector3();

  constructor(src: THREE.Object3D) {
    const props = buildProps(src);
    this.root.add(props.root, this.beam.mesh, this.dust.mesh, this.sparks.mesh, this.hemi, this.bounce, ...this.tubeLights);
    this.tubes = TUBES.map((_, i) => props.mat(`ceiling_tube_${i}`));
    for (const m of this.tubes) {
      if (!m) continue;
      m.emissive.set("#eaf4ff");
      m.emissiveIntensity = 0;
    }
    this.lever = props.get("breaker_lever");
    // the speaker stack's standby ring: a practical, not a beacon
    put(props.mat("backroom__led_cyan"), { emissiveIntensity: 0.9 });

    // clear a path to the breaker: the reel and one crate move out of the way
    props.get("br_reel").position.set(-0.55, 0, -1.25);
    const crate = props.get("br_crate_2");
    crate.position.set(2.05, 0, 0.4);
    crate.rotation.y = 0.4;

    // the torch rides in the Probe's left hand; its spotlight sits in the lens
    this.torch = props.get("torch");
    this.torch.traverse((o) => {
      o.castShadow = false;
    });
    this.lens = props.get("torch_lens");
    this.lensMat = props.mat("torch_lens");
    const s = this.spot;
    s.position.set(0, 0, 0.1);
    s.target.position.set(0, 0, 1);
    s.castShadow = true;
    s.shadow.mapSize.set(1024, 1024);
    s.shadow.radius = 3;
    s.shadow.bias = -0.0005;
    s.shadow.normalBias = 0.01;
    s.shadow.camera.near = 0.05;
    s.shadow.camera.far = 9;
    this.torch.add(s, s.target);
    this.held = { hand: 1, object: this.torch, position: [0, 0.005, 0.035], rotation: [0, 0, 0] };

    const b = this.body;
    b.s = -1.95;
    b.z = 1.75;
    b.yaw = -0.45;
  }

  /**
   * Steer the wheel towards (x, z); true once there and stopped. A balancing wheel
   * can't stop on a pin: it lets go of the throttle inside ARRIVE_R, brakes (leaning
   * back), and wherever it settles counts as arrived.
   */
  private driveTo(x: number, z: number, mag = DRIVE_MAG) {
    const b = this.body;
    const key = x * 1000 + z;
    const dist = Math.hypot(x - b.s, z - b.z);
    if (this.arrivedAt !== key && dist < ARRIVE_R) this.arrivedAt = key;
    if (this.arrivedAt === key) {
      this.input.moveY = 0;
      return b.speed < 0.12;
    }
    this.input.camYaw = Math.atan2(z - b.z, x - b.s);
    this.input.moveY = clamp(dist * 0.3, 0.06, mag);
    return false;
  }

  private faceYaw(yaw: number, dt: number) {
    const b = this.body;
    const diff = Math.atan2(Math.sin(yaw - b.yaw), Math.cos(yaw - b.yaw));
    // set the turn rate outright (the wheel's own yaw damping would fight a nudge)
    b.yawRate = clamp(diff * 5, -3, 3);
    void dt;
    return Math.abs(diff) < 0.06;
  }

  /** Parking brake for the scripted beats: kill any roll so it stays on its mark. */
  private park(dt: number) {
    const b = this.body;
    b.v = damp(b.v, 0, 6, dt);
    b.vLat = damp(b.vLat, 0, 6, dt);
  }

  private setPhase(p: Phase) {
    this.phase = p;
    this.phaseT = 0;
  }

  update({ dt, t, shown, stage, still, camera, bot }: Tick) {
    const d = this.drive.current;
    const scene = loaderStage.scene;
    if (scene.fog !== FOG) scene.fog = FOG;
    // dev-only handle for automated checks (set here: StrictMode builds a spare director)
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __torch: this });
    if (!this.faceGlow.parent) {
      this.faceGlow.position.set(0.42, 0.36, 0);
      bot.add(this.faceGlow);
    }
    this.p = Math.max(this.p, clamp01((shown - 0.3) / 0.68));
    if (stage === "outro" || stage === "handover") this.outro = true;
    this.phaseT += dt;
    const b = this.body;
    this.input.moveY = 0;

    // ---------------- what it is doing ----------------
    switch (this.phase) {
      case "search": {
        const stop = SEARCH[ROUTE[this.route % ROUTE.length]];
        if (this.look < 0) {
          // rolling to the next stop, torch pointing the way
          this.aimWant.set(b.s + Math.cos(b.yaw) * 2, 0.25, b.z + Math.sin(b.yaw) * 2);
          d.force = "focus";
          if (this.driveTo(stop.at[0], stop.at[1])) {
            this.look = 0;
            this.lookT = 0;
          }
        } else {
          this.aimWant.set(...stop.looks[this.look]);
          d.force = "curious";
          this.lookT += dt;
          if (this.lookT > LOOK_S) {
            this.lookT = 0;
            if (Math.random() < 0.35) pushCue(d, { program: "question", dur: 1.2 });
            if (++this.look >= stop.looks.length) {
              this.look = -1;
              this.route++;
              if (this.p >= 0.7 || this.outro) this.setPhase("found");
            }
          }
        }
        break;
      }
      case "found":
        // the beam lands on the breaker box: there it is!
        this.aimWant.copy(BOX);
        if (this.phaseT < dt * 1.5) {
          d.force = "surprised";
          pushCue(d, { program: "alert", dur: 1, now: true });
        }
        if (this.phaseT > 1) this.setPhase("go");
        break;
      case "go": {
        d.force = "focus";
        this.aimWant.copy(BOX);
        if (!this.viaDone) this.viaDone = this.driveTo(VIA.x, VIA.z) || this.phaseT > 6;
        else if (this.driveTo(SPOT.x, SPOT.z, 0.075)) this.setPhase("wait");
        break;
      }
      case "wait": {
        this.aimWant.copy(BOX);
        // settled too far off the mark: creep back
        const off = Math.hypot(SPOT.x - b.s, SPOT.z - b.z);
        if (off > 0.2 && b.speed < 0.3) {
          this.arrivedAt = NaN;
          this.driveTo(SPOT.x, SPOT.z, 0.06);
          break;
        }
        this.park(dt);
        d.force = this.outro ? "focus" : "curious";
        if ((this.faceYaw(-Math.PI / 2, dt) || this.phaseT > 2.5) && this.outro && this.phaseT > 0.3) this.setPhase("pull");
        break;
      }
      case "pull": {
        this.park(dt);
        this.faceYaw(-Math.PI / 2, dt);
        this.aimWant.copy(BOX);
        d.force = "squeeze"; // effort!
        const k = smooth(0.55, 1.15, this.phaseT);
        this.leverA = LEVER_ON * k * k;
        if (k >= 1 && !this.sparked) {
          this.sparked = true;
          this.shake = 1;
          this.sparks.burst(this.v.set(1.25, 1.32, -1.5), 26, 1.6, this.w.set(0, 0.2, 1));
        }
        if (this.phaseT > 1.3) this.setPhase("lights");
        break;
      }
      case "lights":
        this.park(dt);
        this.faceYaw(-Math.PI / 2, dt);
        d.force = this.phaseT < 0.9 ? "surprised" : "star";
        // look up at the tubes as they stutter on
        this.aimWant.set(0.4, 2.2, -0.6);
        if (this.phaseT > 0.95) this.torchOn = damp(this.torchOn, 0, 12, dt); // click
        if (this.phaseT > 1.5) this.setPhase("turn");
        break;
      case "turn":
        this.park(dt);
        d.force = null;
        this.faceYaw(Math.PI / 2, dt); // round to face you
        this.aimWant.set(b.s + Math.cos(b.yaw) * 2, 0.4, b.z + Math.sin(b.yaw) * 2);
        if (!this.greeted && this.phaseT > 0.7) {
          this.greeted = true;
          pushEvent(d, "greet");
        }
        if (stage === "outro" && this.phaseT > 2.6) setStage("handover");
        break;
    }

    b.step(dt, this.input, walls);
    writeDrive(d, b);
    bot.position.set(b.s, b.h, b.z);
    bot.rotation.set(0, -b.yaw, 0);
    bot.updateMatrixWorld();

    // ---------------- the torch hand follows the aim ----------------
    if (still) this.aim.copy(this.aimWant);
    else {
      this.aim.x = damp(this.aim.x, this.aimWant.x, 3.2, dt);
      this.aim.y = damp(this.aim.y, this.aimWant.y, 3.2, dt);
      this.aim.z = damp(this.aim.z, this.aimWant.z, 3.2, dt);
    }
    // the hand in the bot frame (x forward, y up, z right) and the aim relative to it
    const hand = this.hands[1];
    const handLocal = this.v.set(0.01 + hand.x, -0.09 + hand.y, -0.315 + hand.z);
    const to = bot.worldToLocal(this.w.copy(this.aim)).sub(handLocal);
    // glTF hand frame: x = left, y = up, z = forward; torch +Z = (sin ry, -cos ry sin rx, cos ry cos rx)
    const len = Math.max(1e-3, to.length());
    const gx = -to.z / len;
    const gy = to.y / len;
    const gz = to.x / len;
    const tremble = still ? 0 : Math.sin(t * 7.3) * 0.006 + Math.sin(t * 11.1) * 0.004;
    hand.ry = Math.asin(clamp(gx, -0.95, 0.95)) + tremble;
    hand.rx = Math.atan2(-gy, Math.max(0.05, gz)) + tremble * 0.7;
    hand.y = 0.05 + clamp(gy, -0.5, 0.6) * 0.08;
    // the free hand: rests, then reaches up for the lever and throws it
    let free: HandPose | null = null;
    if (this.phase === "pull") {
      const a = this.leverA;
      const grip = this.u.set(PIVOT.x, PIVOT.y - LEVER_ARM * Math.cos(a), PIVOT.z - LEVER_ARM * Math.sin(a) + 0.03);
      const gl = bot.worldToLocal(grip);
      const reach = smooth(0, 0.5, this.phaseT);
      const f = this.hands[0];
      f.x = (gl.x - 0.01) * reach;
      f.y = (gl.y + 0.09) * reach;
      f.z = (gl.z - 0.315) * reach;
      f.rx = -0.6 * reach;
      free = f;
    }
    d.pose.hands = [free, this.torchOn > 0.5 || this.phase !== "turn" ? hand : null];
    // the head follows the beam
    d.pose.head.yaw = clamp(Math.atan2(gx, gz) * 0.8, -0.9, 0.9);
    d.pose.head.pitch = clamp(-Math.atan2(gy, Math.hypot(gx, gz)) * 0.7, -0.45, 0.35);
    d.gaze = { x: clamp(-gx * 0.6, -1, 1), y: clamp(gy * 0.8, -1, 1) };
    this.lever.rotation.x = this.leverA;

    // ---------------- light ----------------
    this.spot.intensity = 14 * this.torchOn;
    put(this.lensMat, { emissiveIntensity: 7 * this.torchOn });
    this.lens.updateWorldMatrix(true, false);
    this.lensPos.setFromMatrixPosition(this.lens.matrixWorld);
    this.dir.set(0, 0, 1).transformDirection(this.torch.matrixWorld);
    this.beam.aim(this.lensPos, this.w.copy(this.lensPos).add(this.dir));
    this.beam.uIntensity.value = 0.16 * this.torchOn;
    const lightsT = this.phase === "lights" ? this.phaseT : this.phase === "turn" ? 9 : -1;
    let lit = 0;
    this.tubes.forEach((m, i) => {
      const on = lightsT >= 0 && tubeOn(i, lightsT);
      const glow = on ? 5 + (still ? 0 : Math.sin(t * 120 + i) * 0.2) : 0;
      put(m, { emissiveIntensity: glow });
      this.tubeLights[i].intensity = on ? TUBE_CD : 0;
      if (on) lit++;
    });
    this.hemi.intensity = 0.012 + lit * ROOM_FILL;
    // the bounce: just off the lit spot, towards the torch; brighter the nearer the surface
    const hit = this.lensPos.distanceTo(this.aim);
    this.bounce.position.copy(this.aim).lerp(this.lensPos, Math.min(0.6, BOUNCE.pull / Math.max(hit, 0.3)));
    this.bounce.intensity = BOUNCE.intensity * this.torchOn * clamp(1.4 / (0.5 + hit), 0.2, 1.2);
    this.faceGlow.intensity = lit ? 0 : 0.2;
    this.sparks.update(dt);
    this.shake = Math.max(0, this.shake - dt * 3);
    const room = lit / 3;
    this.dust.update(
      dt,
      t,
      (q) => inCone(q, this.lensPos, this.dir, 0.3, 3.4) * 1.8 * this.torchOn + room * 0.08,
      still,
    );

    // ---------------- camera ----------------
    const botP = this.u.set(b.s, 0.75, b.z);
    let pos: THREE.Vector3;
    let at: THREE.Vector3;
    if (this.phase === "search" || this.phase === "found") {
      pos = this.v.set(2.55 + (still ? 0 : Math.sin(t * 0.2) * 0.12), 1.6, 3.05);
      at = this.w.set(-0.25, 0.55, -0.35).lerp(botP, 0.45);
    } else if (this.phase === "go" || this.phase === "wait" || (this.phase === "pull" && this.phaseT < 1.2)) {
      // front right, over the crates: the Probe, the box and the lever in one shot
      pos = this.v.set(2.85, 1.95, 1.55);
      at = this.w.set(1.05, 1.05, -1.3);
    } else if (this.phase === "pull" || (this.phase === "lights" && this.phaseT < 1.2)) {
      pos = this.v.set(2.6, 1.75, 2.6);
      at = this.w.set(0.3, 1.05, -0.9);
    } else {
      pos = this.v.set(b.s + 0.3, 1.12, b.z + 2.05);
      at = this.w.set(b.s, 0.88, b.z);
    }
    const rate = still ? 30 : 1.7;
    this.camPos.lerp(pos, 1 - Math.exp(-rate * dt));
    this.camLook.lerp(at, 1 - Math.exp(-rate * 1.4 * dt));
    camera.position.copy(this.camPos);
    if (this.shake > 0 && !still) camera.position.y += (Math.random() - 0.5) * 0.02 * this.shake;
    camera.lookAt(this.camLook);
  }

  dispose() {
    this.beam.dispose();
    this.dust.dispose();
    this.sparks.dispose();
    this.env.dispose();
    this.spot.shadow.dispose();
    if (loaderStage.scene.fog === FOG) loaderStage.scene.fog = null;
  }
}

export function Torch({ reducedMotion }: { reducedMotion: boolean }) {
  const src = useProps(URL);
  const director = useMemo(() => new TorchDirector(src), [src]);
  return <SceneView director={director} reducedMotion={reducedMotion} />;
}
