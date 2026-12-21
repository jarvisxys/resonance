"use client";

import { useMemo } from "react";
import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { makeDrive, pushCue, type HandPose } from "../../bot/drive";
import { REST } from "../../bot/wheel";
import { setStage } from "../../load";
import { Butterfly, type Orbit } from "../butterfly";
import { inCone, makeBeam, makeDust, makeFloor, makeScreen } from "../fx";
import { buildProps, SceneView, useProps, type Director, type Tick } from "../scene";
import { clamp01, damp, darkEnv, loaderStage, put, smooth } from "../stage";

// Scene 2, "late-night jam": a small stage light over a two-octave synth, and the
// Probe behind it, head down, playing. It plays a real pattern in time with its own
// groove (112 BPM, A minor): the right hand a pentatonic melody, the left the bass,
// and the keys go down under its pads. The sequencer's step LEDs fill up as the city
// loads and the synth's little screen shows the load. At 100% it runs up the keys,
// lands a final chord and throws both hands up.
// A glowing white butterfly loops round it the whole time, lighting it as it passes;
// the Probe glances up at it now and then, and at the end it lands on the Probe's head.

const URL = "/models/loader-synth.glb";
const BPM = 112;
const EIGHTH = 60 / BPM / 2;
const BOT = { x: 0.068, z: -0.36 }; // the Probe stands at the player side (-Z), facing +Z
const FOG = new THREE.Fog("#020203", 3.2, 9);
const LAMP = new THREE.Vector3(0.35, 2.55, 0.55);
const LAMP_AT = new THREE.Vector3(0.05, 0.5, -0.2);
const BLACK = new Set([1, 3, 6, 8, 10]);
/** the butterfly's loop: round the head at face height, clear of it (head + headphones ~0.34 m) and above the keys (0.5 m) */
const FLIGHT: Orbit = { center: new THREE.Vector3(BOT.x, 0, BOT.z), rx: 0.78, rz: 0.58, y: [0.9, 1.26], speed: 0.55 };
const GLANCE_EVERY = 6.5; // s: the Probe looks up at the butterfly
const GLANCE_FOR = 1.9;
const PERCH_AT = 0.55; // s into the outro it heads for the Probe's head
/** on the head's top front edge (head frame, glTF: +x its left, +z forward): from the close-up
 *  camera its wings stand up against the dark, not against the white shell */
const PERCH = new THREE.Vector3(0.07, 0.392, 0.17);

type Note = { at: number; dur: number; key: number };

/** 32 eighths (4 bars), looped: a pentatonic melody over Am / F / C / G. */
const melody = (keys: (number | null)[], from = 0): Note[] => {
  const out: Note[] = [];
  keys.forEach((k, i) => {
    if (k === null) return;
    let dur = 1;
    while (i + dur < keys.length && keys[i + dur] === null && dur < 2) dur++;
    out.push({ at: from + i, dur, key: k });
  });
  return out;
};
const _ = null;
const RIGHT: Note[] = melody([
  21, _, 19, 16, 19, _, 21, 24, 21, _, 19, 16, 14, _, 16, _,
  16, _, 19, 21, 19, 16, 14, _, 12, _, 14, 16, 19, _, 16, _,
]);
// the bass: root on beat 1, fifth below on beat 3
const LEFT: Note[] = [9, 4, 5, 0, 0, 7, 7, 2].map((key, i) => ({ at: i * 4, dur: 3, key }));
const LOOP = 32;

type Spring = { x: number; v: number };

class SynthDirector implements Director {
  readonly root = new THREE.Group();
  readonly drive = { current: makeDrive() };
  readonly env = darkEnv([
    [0.3, 0.05, 100, "#ffe6cc", 0.9],
    [0.75, 0.35, 80, colors.pulseMagenta, 0.3],
    [0.1, 0.4, 70, colors.hazeLilac, 0.2],
  ]);
  readonly awake = true;

  private key = new THREE.SpotLight("#ffe6cc", 5.5, 0, 0.36, 0.8, 1);
  private stage = new THREE.SpotLight(colors.pulseMagenta, 9, 0, 0.5, 0.7, 1.4);
  private back = new THREE.PointLight(colors.hazeLilac, 2.2, 6, 2);
  private front = new THREE.PointLight("#e6e0f2", 2.4, 8, 2);
  private panel = new THREE.PointLight(colors.ionCyan, 0.35, 1.2, 2);
  private fill = new THREE.HemisphereLight("#2a2838", "#000000", 0.1);
  private beam = makeBeam({ radius: 0.85, length: 2.7, color: "#ffe9d2", intensity: 0.13 });
  private dust = makeDust({ count: 220, min: [-1, 0.1, -1.2], max: [1.2, 2.5, 1.2] });
  private floor = makeFloor();
  private screen = makeScreen(256, 128);
  private fly = new Butterfly();
  private headNode: THREE.Object3D | null = null;

  private keys: { o: THREE.Object3D; rest: number; x: number; black: boolean; down: Spring }[] = [];
  private steps: (THREE.MeshStandardMaterial | null)[] = [];
  private knobs: THREE.Object3D[] = [];
  private power: THREE.MeshStandardMaterial | null;
  private hands: [HandPose, HandPose] = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ];
  private outroT = -1;
  private cueIn = 2.5;
  private flourish = { up: false };
  private camPos = new THREE.Vector3(1.3, 1.3, 2.4);
  private camLook = new THREE.Vector3(0.05, 0.7, -0.15);
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private axis = new THREE.Vector3();
  private p = 0;

  constructor(src: THREE.Object3D) {
    const props = buildProps(src);
    this.root.add(props.root, this.floor.mesh, this.beam.mesh, this.dust.mesh, this.fly.root);
    for (let i = 0; i < 25; i++) {
      const o = props.get(`key_${String(i).padStart(2, "0")}`);
      this.keys.push({ o, rest: o.rotation.x, x: o.position.x, black: BLACK.has(i % 12), down: { x: 0, v: 0 } });
    }
    for (let i = 0; i < 16; i++) this.steps.push(props.mat(`step_${String(i).padStart(2, "0")}`));
    for (const n of ["synth_knob_0", "synth_knob_1", "synth_knob_2", "synth_knob_3", "synth_knob_vol"]) this.knobs.push(props.get(n));
    this.power = props.mat("synth_power_led");
    const scr = props.get("synth_screen") as THREE.Mesh;
    if (scr.isMesh) scr.material = new THREE.MeshBasicMaterial({ map: this.screen.texture, color: new THREE.Color().setScalar(0.9) });

    const k = this.key;
    k.position.copy(LAMP);
    k.target.position.copy(LAMP_AT);
    k.castShadow = true;
    k.shadow.mapSize.set(1024, 1024);
    k.shadow.radius = 4;
    k.shadow.bias = -0.0004;
    k.shadow.normalBias = 0.01;
    // a pink stage light from behind: rims the Probe and the synth's edges
    const s = this.stage;
    s.position.set(-1.3, 2.1, -1.9);
    s.target.position.set(0.05, 0.75, -0.3);
    this.back.position.set(1.5, 1.6, -1.7);
    this.front.position.set(-1.3, 1.7, 2.2);
    this.panel.position.set(-0.15, 0.62, 0.1);
    this.root.add(k, k.target, s, s.target, this.back, this.front, this.panel, this.fill);
    this.beam.aim(LAMP, LAMP_AT);
    this.axis.subVectors(LAMP_AT, LAMP).normalize();
  }

  /** Hand node target for a point on the keys (synth frame), as an offset from rest. */
  private reach(out: HandPose, side: 0 | 1, x: number, y: number, z: number) {
    out.x = z - BOT.z - 0.01;
    out.y = y - REST + 0.09;
    out.z = -(x - BOT.x) - (side === 0 ? 0.315 : -0.315);
  }

  /** Where a hand is in its part at time `tau` (eighths): key position, lift, and which key is down. */
  private play(notes: Note[], tau: number) {
    const loopT = ((tau % LOOP) + LOOP) % LOOP;
    let i = notes.length - 1;
    for (let j = 0; j < notes.length; j++) if (notes[j].at <= loopT) i = j;
    const n = notes[i];
    const next = notes[(i + 1) % notes.length];
    const local = loopT - n.at + (loopT < n.at ? LOOP : 0);
    const span = (next.at - n.at + LOOP) % LOOP || LOOP;
    const press = Math.min(n.dur * 0.72, span - 0.35);
    if (local < press) return { key: n.key, to: n.key, u: 0, down: true };
    const u = clamp01((local - press) / (span - press));
    return { key: n.key, to: next.key, u, down: false };
  }

  private keyPoint(i: number, out: THREE.Vector3) {
    const k = this.keys[i];
    return out.set(k.x, k.black ? 0.482 : 0.472, k.black ? -0.045 : -0.088);
  }

  update({ dt, t, shown, stage, still, camera, bot }: Tick) {
    const d = this.drive.current;
    const scene = loaderStage.scene;
    if (scene.fog !== FOG) scene.fog = FOG;
    this.p = Math.max(this.p, clamp01((shown - 0.3) / 0.68));
    const outro = stage === "outro" || stage === "handover";
    if (outro && this.outroT < 0) this.outroT = 0;
    if (this.outroT >= 0) this.outroT += dt;
    const ot = this.outroT;

    bot.position.set(BOT.x, REST, BOT.z);
    bot.rotation.set(0, -Math.PI / 2, 0);
    // swaying to its own music
    const beatPos = (t * BPM) / 60;
    const kick = Math.exp(-(beatPos % 1) * 7);
    d.pitch = still ? 0 : Math.sin(beatPos * Math.PI) * 0.018;
    d.roll = still ? 0 : Math.sin(beatPos * Math.PI * 0.5) * 0.025;

    // ---- the hands ----
    const tau = t / EIGHTH + 0.12; // a touch early: the springs carry the hands there just in time
    const pressed = new Set<number>();
    const sides: [Note[], 0 | 1][] = [
      [RIGHT, 0],
      [LEFT, 1],
    ];
    for (const [notes, side] of sides) {
      const h = this.hands[side];
      let pt: THREE.Vector3;
      let lift: number;
      if (ot >= 0 && ot < 1.1 && side === 0) {
        // the flourish: a run up the white keys
        const run = [12, 14, 16, 17, 19, 21, 23, 24];
        const f = clamp01(ot / 0.95) * (run.length - 1);
        const i = Math.floor(f);
        const a = this.keyPoint(run[i], this.v);
        const b = this.keyPoint(run[Math.min(run.length - 1, i + 1)], this.w);
        pt = a.lerp(b, f - i);
        lift = 0.004;
        if (f - i < 0.6) pressed.add(run[i]);
      } else if (ot >= 1.1 && ot < 1.75) {
        // the last chord: A with both hands, held
        const k = side === 0 ? 21 : 9;
        pt = this.keyPoint(k, this.v);
        lift = -0.007;
        pressed.add(k);
      } else if (ot >= 1.75) {
        // ta-da: both hands up
        pt = this.keyPoint(side === 0 ? 21 : 9, this.v);
        pt.y += 0.34 * smooth(1.75, 2.1, ot);
        pt.x += (side === 0 ? -0.16 : 0.16) * smooth(1.75, 2.1, ot);
        lift = 0;
      } else {
        const s = this.play(notes, tau);
        const a = this.keyPoint(s.key, this.v);
        const b = this.keyPoint(s.to, this.w);
        const e = s.u * s.u * (3 - 2 * s.u);
        pt = a.lerp(b, e);
        lift = s.down ? -0.007 : 0.012 + Math.sin(s.u * Math.PI) * 0.03;
        if (s.down) pressed.add(s.key);
      }
      this.reach(h, side, pt.x, pt.y + 0.027 + lift, pt.z);
      h.rx = ot >= 1.75 ? 0 : -0.12; // wrists tipped, like fingers on the keys
      h.rz = (side === 0 ? -1 : 1) * 0.1;
      d.pose.hands[side] = h;
    }

    // ---- keys go down under the pads ----
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i];
      const target = pressed.has(i) ? 1 : 0;
      k.down.x = damp(k.down.x, target, target ? 40 : 22, dt);
      k.o.rotation.x = k.rest - k.down.x * (k.black ? 0.09 : 0.075);
    }

    // ---- the butterfly: loops round, then lands on its head ----
    this.headNode ??= bot.getObjectByName("head") ?? null;
    if (ot >= PERCH_AT && this.headNode) this.fly.perch(this.headNode, PERCH);
    this.fly.update(dt, t, FLIGHT, camera, still);

    // ---- face: happy eyes, head down over the keys, notes now and then ----
    // every few seconds it looks up from the keys and follows the butterfly
    const gl = ot >= 0 ? 0 : smooth(0, 0.35, t % GLANCE_EVERY) * (1 - smooth(GLANCE_FOR - 0.4, GLANCE_FOR, t % GLANCE_EVERY));
    const fp = this.fly.pos;
    const right = -(fp.x - BOT.x); // its right is world -X (it faces +Z)
    const lookX = THREE.MathUtils.clamp(right / 0.7, -1, 1);
    const lookY = THREE.MathUtils.clamp((fp.y - 1.0) / 0.5, -0.3, 0.6);
    d.force = ot >= 1.2 ? "star" : "happy";
    d.gaze = {
      x: Math.sin(t * 0.6) * 0.25 * (1 - gl) + lookX * gl,
      y: (ot >= 1.75 ? 0.2 : -0.55) * (1 - gl) + lookY * gl,
    };
    d.pose.head.pitch = (ot >= 1.75 ? -0.05 : 0.2 + (still ? 0 : kick * 0.06)) * (1 - gl) + -0.05 * gl;
    d.pose.head.roll = still ? 0 : Math.sin(beatPos * Math.PI * 0.5) * 0.07;
    this.cueIn -= dt;
    if (!outro && this.cueIn <= 0) {
      pushCue(d, Math.random() < 0.6 ? { program: "note" } : { program: "eq", dur: 3 });
      this.cueIn = 6 + Math.random() * 3;
    }
    if (ot >= 1.75 && !this.flourish.up) {
      this.flourish.up = true;
      pushCue(d, { program: "heart", now: true, dur: 2 });
    }
    if (stage === "outro" && ot > 3.4) setStage("handover");

    // ---- the sequencer: steps fill as the city loads, the playhead runs over them ----
    const head = Math.floor(tau) % 16;
    const lit = Math.ceil(this.p * 16);
    this.steps.forEach((m, i) => {
      const on = i < lit || ot >= 0;
      put(m, { emissiveIntensity: i === head ? 3.2 : on ? 0.9 : 0.06 });
    });
    put(this.power, { emissiveIntensity: 3 + kick * 3 });
    this.knobs.forEach((o, i) => o.rotation.set(0, Math.sin(t * (0.3 + i * 0.17) + i) * 0.8, 0));
    this.drawScreen(t, tau, ot);

    // ---- lights ----
    this.stage.intensity = 7 + kick * 4;
    this.panel.intensity = 0.18 + kick * 0.08;
    this.dust.update(dt, t, (p) => inCone(p, LAMP, this.axis, 0.32, 3) * 1.5, still);

    // ---- camera: a slow drift around the front, then onto the face ----
    const o = ot < 0 ? 0 : smooth(1.4, 3.2, ot);
    const th = 0.5 - this.p * 0.75 + (still ? 0 : Math.sin(t * 0.21) * 0.05);
    const r = 2.75 - this.p * 0.35;
    const want = this.v.set(Math.sin(th) * r, 1.3 - this.p * 0.1, Math.cos(th) * r);
    want.lerp(this.w.set(0.18, 1.12, 0.75), o);
    this.camPos.lerp(want, 1 - Math.exp(-(still ? 30 : 2.2) * dt));
    const look = this.v.set(0.06, 0.62, -0.18).lerp(this.w.set(BOT.x, 1.03, BOT.z + 0.1), o); // high enough to keep the butterfly on its head in frame
    this.camLook.lerp(look, 1 - Math.exp(-(still ? 30 : 3) * dt));
    camera.position.copy(this.camPos);
    camera.lookAt(this.camLook);
  }

  /** The synth's OLED: a live trace of the note being played, and the load. */
  private drawScreen(t: number, tau: number, ot: number) {
    const { ctx, texture } = this.screen;
    // the screen lies flat, read from the camera side: its UVs come out rotated 180 degrees
    ctx.setTransform(-1, 0, 0, -1, 256, 128);
    ctx.fillStyle = "#020405";
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = "rgba(111,227,242,0.12)";
    ctx.lineWidth = 1;
    for (let x = 16; x < 256; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 18);
      ctx.lineTo(x, 92);
      ctx.stroke();
    }
    const n = this.play(RIGHT, tau);
    const freq = 2 + ((n.key % 12) / 12) * 3;
    const amp = n.down ? 26 : 10;
    ctx.strokeStyle = colors.ionCyan;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = colors.ionCyan;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    for (let x = 0; x <= 256; x += 2) {
      const ph = (x / 256) * Math.PI * 2 * freq + t * 9;
      const saw = ((ph / Math.PI) % 2) - 1;
      const y = 55 + (Math.sin(ph) * 0.65 + saw * 0.35) * amp;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.font = "bold 17px ui-monospace, Menlo, Consolas, monospace";
    ctx.fillStyle = colors.ceramic;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    const pct = Math.round(this.p * 100);
    ctx.fillText(ot >= 0 ? "READY" : `LOAD ${String(pct).padStart(3, " ")}%`, 10, 118);
    ctx.textAlign = "right";
    ctx.fillStyle = colors.pulseMagenta;
    ctx.fillText(`${BPM}`, 246, 118);
    ctx.fillStyle = "rgba(111,227,242,0.18)";
    ctx.fillRect(10, 98, 236, 3);
    ctx.fillStyle = colors.ionCyan;
    ctx.fillRect(10, 98, 236 * (ot >= 0 ? 1 : this.p), 3);
    texture.needsUpdate = true;
  }

  dispose() {
    this.beam.dispose();
    this.dust.dispose();
    this.floor.dispose();
    this.env.dispose();
    this.screen.texture.dispose();
    this.fly.dispose();
    this.key.shadow.dispose();
    if (loaderStage.scene.fog === FOG) loaderStage.scene.fog = null;
  }
}

export function Synth({ reducedMotion }: { reducedMotion: boolean }) {
  const src = useProps(URL);
  const director = useMemo(() => new SynthDirector(src), [src]);
  return <SceneView director={director} reducedMotion={reducedMotion} />;
}
