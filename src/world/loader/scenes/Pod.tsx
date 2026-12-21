"use client";

import { useMemo } from "react";
import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { makeDrive, pushCue, pushEvent, type HandPose } from "../../bot/drive";
import { WheelBody, writeDrive } from "../../bot/wheel";
import { setStage } from "../../load";
import { makeDust, makeFloor, makeScreen } from "../fx";
import { buildProps, SceneView, useProps, type Director, type Tick } from "../scene";
import { clamp01, darkEnv, loaderStage, put, smooth } from "../stage";

// Scene 3, "charging dock": the Probe asleep in its charging pod, head tipped over,
// little Zs drifting off its screen. The dock's rings pulse under its wheel, a slow
// charge field climbs it, and the pod's own screen counts the charge up with the
// city's load (the Probe's face shows it too, now and then, like a phone on a
// charger). At 100% the status light turns cyan, the Probe blinks awake, stretches,
// and rolls off the dock towards you. This is also the reduced-motion scene: then it
// just wakes up where it is.

const URL = "/models/loader-pod.glb";
const PLATE = 0.071;
const BASE_R = 0.68;
const OUT_Z = 1.05; // where it rolls to
/** the charge field: rings of light climbing past the sleeper. The radius clears the bot's
 *  widest point (hands 0.37 m, headphones 0.33 m) and stays inside the pod wall (0.54 m),
 *  so a ring never cuts through the bot */
const FIELD_R = 0.46;
const FIELD_RISE = 1.32; // from the plate to just over the bow
const FIELD_PERIOD = 2.6; // s per ring
const FIELD_GLOW = 0.55;
const FOG = new THREE.Fog("#020203", 3.4, 9.5);
const LAMP = new THREE.Vector3(0, 1.5, -0.08);

class PodDirector implements Director {
  readonly root = new THREE.Group();
  readonly drive = { current: makeDrive() };
  readonly env = darkEnv([
    [0.25, 0.08, 80, "#ffd9b0", 0.7],
    [0.25, 0.5, 120, colors.ionCyan, 0.25],
    [0.75, 0.4, 70, colors.hazeLilac, 0.15],
  ]);
  readonly awake = true;

  private body = new WheelBody((e) => pushEvent(this.drive.current, e));
  private key = new THREE.SpotLight("#ffd8b0", 1.6, 0, 0.75, 0.9, 1.2);
  private plate = new THREE.PointLight(colors.ionCyan, 0.3, 1.4, 2);
  private edgeL = new THREE.PointLight(colors.ionCyan, 0.25, 2.2, 2);
  private edgeR = new THREE.PointLight(colors.ionCyan, 0.25, 2.2, 2);
  private front = new THREE.PointLight("#ddd6ee", 1.4, 8, 2);
  private screenGlow = new THREE.PointLight(colors.ionCyan, 0.25, 1.4, 2);
  private fill = new THREE.HemisphereLight("#262436", "#000000", 0.07);
  private dust = makeDust({ count: 140, min: [-0.6, 0.1, -0.5], max: [0.6, 1.5, 0.5], color: "#cdeff5", size: 0.0026 });
  private floor = makeFloor();
  private screen = makeScreen(256, 160);
  private field: THREE.Mesh[] = [];
  private fieldMat: THREE.MeshBasicMaterial;

  private rings: (THREE.MeshStandardMaterial | null)[];
  private edge: THREE.MeshStandardMaterial | null;
  private lamp: THREE.MeshStandardMaterial | null;
  private status: (THREE.MeshStandardMaterial | null)[];
  private hands: [HandPose, HandPose] = [
    { x: 0.07, y: -0.075, z: -0.05, rx: 0.35 },
    { x: 0.07, y: -0.075, z: 0.05, rx: 0.35 },
  ];
  private p = 0;
  private outroT = -1;
  private batteryIn = 2.2;
  private woke = { open: false, stretch: false, roll: false, wave: false };
  private floorY = PLATE;
  private camPos = new THREE.Vector3(0.9, 1.05, 3.1);
  private camLook = new THREE.Vector3(0.1, 0.75, 0);
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private input = { moveX: 0, moveY: 0, boost: false, hop: false, camYaw: Math.PI / 2 };

  constructor(src: THREE.Object3D) {
    const props = buildProps(src);
    this.root.add(props.root, this.floor.mesh, this.dust.mesh);
    this.rings = [props.mat("pod_ring_0"), props.mat("pod_ring_1"), props.mat("pod_ring_2")];
    this.edge = props.mat("pod_edge_led");
    this.lamp = props.mat("pod_lamp");
    this.status = [props.mat("pod_status_0"), props.mat("pod_status_1"), props.mat("pod_status_2")];
    const scr = props.get("pod_screen") as THREE.Mesh;
    if (scr.isMesh) scr.material = new THREE.MeshBasicMaterial({ map: this.screen.texture, color: new THREE.Color().setScalar(0.95) });


    // the dome lamp: a soft, warm night light straight down on the sleeper
    const k = this.key;
    k.position.copy(LAMP);
    k.target.position.set(0, 0, 0.05);
    k.castShadow = true;
    k.shadow.mapSize.set(1024, 1024);
    k.shadow.radius = 6;
    k.shadow.bias = -0.0004;
    k.shadow.normalBias = 0.012;
    k.shadow.camera.near = 0.15;
    this.plate.position.set(0, 0.12, 0.26);
    this.edgeL.position.set(-0.55, 0.85, 0.5);
    this.edgeR.position.set(0.55, 0.85, 0.5);
    this.front.position.set(1.3, 1.9, 2.8);
    this.screenGlow.position.set(0.8, 1.1, 0.5);
    this.root.add(k, k.target, this.plate, this.edgeL, this.edgeR, this.front, this.screenGlow, this.fill);

    // the charge field: thin rings of light climbing the Probe
    this.fieldMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colors.ionCyan).multiplyScalar(2.2),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const geo = new THREE.TorusGeometry(FIELD_R, 0.0028, 6, 160);
    geo.rotateX(Math.PI / 2);
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(geo, this.fieldMat.clone());
      m.renderOrder = 10;
      this.field.push(m);
      this.root.add(m);
    }

    const b = this.body;
    b.yaw = Math.PI / 2; // facing out of the pod (+Z)
  }

  update({ dt, t, shown, stage, still, camera, bot }: Tick) {
    const d = this.drive.current;
    const scene = loaderStage.scene;
    if (scene.fog !== FOG) scene.fog = FOG;
    this.p = Math.max(this.p, clamp01((shown - 0.3) / 0.68));
    const p = this.p;
    const outro = stage === "outro" || stage === "handover";
    if (outro && this.outroT < 0) this.outroT = 0;
    if (this.outroT >= 0) this.outroT += dt;
    const ot = this.outroT;
    const wk = this.woke;

    // ---- the body: asleep on the plate, then up and rolling out ----
    const rolling = ot >= 2.1 && !still;
    this.input.moveY = rolling ? clamp01((OUT_Z - this.body.z) * 1.6) * 0.15 : 0;
    this.body.step(dt, this.input);
    if (!rolling) this.body.yawRate += ((Math.PI / 2 - this.body.yaw) * 6 - this.body.yawRate * 3) * dt;
    // the base is a step down from the plate: keep the world height, let it drop
    const r = Math.hypot(this.body.s, this.body.z);
    const floor = r < BASE_R - 0.02 ? PLATE : 0;
    if (floor < this.floorY) this.body.h += this.floorY - floor;
    this.floorY = floor;
    writeDrive(d, this.body);
    const asleep = ot < 0.35;
    if (asleep && !still) {
      d.squash += Math.sin(t * 1.25) * 0.005; // breathing on its springs
      d.pitch += 0.05; // slumped forward
    }
    bot.position.set(this.body.s, floor + this.body.h, this.body.z);
    bot.rotation.set(0, -this.body.yaw, 0);

    // ---- pose ----
    if (asleep) {
      d.force = "sleep";
      d.pose.hands = this.hands;
      d.pose.head.roll = 0.14;
      d.pose.head.pitch = 0.08;
    } else {
      if (!wk.open) {
        wk.open = true;
        d.force = "surprised"; // eyes pop open
        pushCue(d, { program: "off" });
        d.pose.head.roll = 0;
        d.pose.head.pitch = 0;
      }
      if (ot >= 0.95 && !wk.stretch) {
        wk.stretch = true;
        d.force = null;
        pushEvent(d, "wake"); // happy little boot blink
      }
      // a big stretch: hands up and out, head back
      const s = smooth(0.9, 1.3, ot) * (1 - smooth(1.75, 2.1, ot));
      if (s > 0) {
        const up: HandPose = { x: 0.02, y: 0.42 * s, z: 0.12 * s, rz: -0.5 * s };
        const upR: HandPose = { x: 0.02, y: 0.42 * s, z: -0.12 * s, rz: 0.5 * s };
        d.pose.hands = [up, upR];
        d.pose.head.pitch = -0.18 * s;
      } else d.pose.hands = [null, null];
      if (ot >= 2.9 && !wk.wave) {
        wk.wave = true;
        pushEvent(d, "wave");
      }
      if (stage === "outro" && ot > (still ? 2.8 : 4.3)) setStage("handover");
    }
    // now and then the sleeping screen shows the charge, like a phone on its charger
    this.batteryIn -= dt;
    if (asleep && this.batteryIn <= 0) {
      pushCue(d, { program: "battery", text: p.toFixed(2), dur: 2.4 });
      this.batteryIn = 5.5;
    }

    // ---- the dock ----
    const charged = ot >= 0;
    const level = charged ? 1 : p;
    this.rings.forEach((m, i) => {
      const ph = (((t * 0.9 - i * 0.22) % 1) + 1) % 1; // a pulse running outward ring by ring
      const wave = Math.exp(-ph * 5);
      const k = charged ? Math.max(0, 1 - ot * 0.8) * 3 : 0.35 + level * 0.5 + (still ? 0 : wave * 2.2);
      put(m, { emissiveIntensity: k });
    });
    const breathe = 0.5 + 0.5 * Math.sin(t * 1.3);
    put(this.edge, { emissiveIntensity: charged ? 0.75 + Math.max(0, 1 - ot * 2) * 1.5 : 0.22 + breathe * 0.5 });
    put(this.lamp, { emissiveIntensity: charged ? 2 + smooth(0.2, 1, ot) * 6 : 1.4 });
    this.key.intensity = charged ? 1.6 + smooth(0.2, 1, ot) * 3 : 1.6;
    // stepping out of the pod, it steps into the room's light
    this.front.intensity = 1.4 + (charged ? smooth(1.6, 3, ot) * 2.4 : 0);
    const blink = t % 1.2 < 0.6;
    put(this.status[0], { emissiveIntensity: charged ? 0.05 : blink ? 6 : 0.4 });
    put(this.status[1], { emissiveIntensity: charged ? 7 : 0.15 });
    put(this.status[2], { emissiveIntensity: 3 });
    this.plate.intensity = charged ? Math.max(0.05, 0.5 - ot * 0.4) : 0.18 + level * 0.15 + breathe * 0.1;
    this.edgeL.intensity = this.edgeR.intensity = charged ? 0.12 : 0.05 + breathe * 0.07;

    // the charge field climbs the sleeper every couple of seconds
    this.field.forEach((m, i) => {
      const u = (t / FIELD_PERIOD + i * 0.5) % 1;
      m.position.set(this.body.s, PLATE + 0.03 + u * FIELD_RISE, this.body.z);
      m.scale.setScalar(1 - u * 0.04); // barely narrows: it must stay clear of the head
      put(m.material as THREE.MeshBasicMaterial, {
        opacity: charged || still ? 0 : Math.sin(u * Math.PI) * FIELD_GLOW * (0.5 + level * 0.5),
      });
    });
    this.drawScreen(t, level, charged);
    this.dust.update(dt, t, (q) => (q.y > 0.2 ? 0.5 * clamp01(1 - Math.hypot(q.x, q.z) / 0.55) : 0), still);

    // ---- camera: creep in on the sleeper; follow it out; end on the face ----
    const o = ot < 0 ? 0 : smooth(1.8, 4.0, ot);
    const drift = still ? 0 : Math.sin(t * 0.25) * 0.08;
    const want = this.v.set(0.95 - p * 0.35 + drift, 1.05 - p * 0.05, 3.1 - p * 0.7);
    want.lerp(this.w.set(0.36, 1.12, this.body.z + 2.15), o);
    this.camPos.lerp(want, 1 - Math.exp(-(still ? 30 : 2) * dt));
    const look = this.v.set(0.08, 0.72, 0).lerp(this.w.set(this.body.s, 0.88, this.body.z), o);
    this.camLook.lerp(look, 1 - Math.exp(-(still ? 30 : 3) * dt));
    camera.position.copy(this.camPos);
    camera.lookAt(this.camLook);
  }

  /** The dock's screen: charge level, a bar, and its state. */
  private drawScreen(t: number, level: number, charged: boolean) {
    const { ctx, texture } = this.screen;
    ctx.setTransform(1, 0, 0, -1, 0, 160); // the screen's UVs run bottom to top
    ctx.fillStyle = "#03080a";
    ctx.fillRect(0, 0, 256, 160);
    ctx.textBaseline = "alphabetic";
    ctx.font = "bold 15px ui-monospace, Menlo, Consolas, monospace";
    ctx.fillStyle = "rgba(185,180,214,0.7)";
    ctx.textAlign = "left";
    ctx.fillText("DOCK 02", 14, 26);
    ctx.textAlign = "right";
    ctx.fillStyle = charged ? colors.ionCyan : colors.sodiumAmber;
    ctx.fillText(charged ? "CHARGED" : t % 1.2 < 0.8 ? "CHARGING" : "", 242, 26);
    ctx.textAlign = "left";
    ctx.font = "bold 56px ui-monospace, Menlo, Consolas, monospace";
    ctx.fillStyle = colors.ceramic;
    ctx.shadowColor = colors.ionCyan;
    ctx.shadowBlur = 10;
    ctx.fillText(`${Math.round(level * 100)}%`, 14, 94);
    ctx.shadowBlur = 0;
    // segmented bar
    for (let i = 0; i < 20; i++) {
      const on = (i + 0.5) / 20 <= level;
      ctx.fillStyle = on ? (i < 4 ? colors.sodiumAmber : colors.ionCyan) : "rgba(111,227,242,0.1)";
      ctx.fillRect(14 + i * 11.4, 116, 8.4, 22);
    }
    texture.needsUpdate = true;
  }

  dispose() {
    this.dust.dispose();
    this.floor.dispose();
    this.env.dispose();
    this.screen.texture.dispose();
    this.key.shadow.dispose();
    this.field.forEach((m) => {
      (m.material as THREE.Material).dispose();
    });
    this.field[0]?.geometry.dispose();
    this.fieldMat.dispose();
    if (loaderStage.scene.fog === FOG) loaderStage.scene.fog = null;
  }
}

export function Pod({ reducedMotion }: { reducedMotion: boolean }) {
  const src = useProps(URL);
  const director = useMemo(() => new PodDirector(src), [src]);
  return <SceneView director={director} reducedMotion={reducedMotion} />;
}
