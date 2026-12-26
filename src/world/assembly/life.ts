import * as THREE from "three/webgpu";
import { texture, uniform } from "three/tsl";
import { input, view } from "../input";
import { probe } from "../probe/physics";
import { frameAt, toWorld } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { rng } from "../ring/rng";
import { KIT_PLACED } from "../kit/kit";
import anchorsJson from "./anchors.json";
import { ASSEMBLY } from "./config";
import { ArmDriver, type ArmKey, applyPose, clamp, mixPose, POSES, smooth, STAND, walkPose, wob, type Pose } from "./motion";
import { type Rig, RigPool } from "./rigs";
import { launch, startDrone } from "../drone/state";
import { armRise, assemblyAction, assemblyHold, drawGym, gym, useAssembly, type AssemblyPrompt } from "./state";

// The Assembly District, live (idea #40): every machine in district 4 moving in real time.
//   Aa Lattice Spire  climbing carriages weld the legs; the crown crane slings sections
//   Ab Arm Works      an indexing line, four arms weld and fasten each part (take one: F)
//   Ac Training Gym   six robots learn to walk, fall, respawn; the reward graph climbs (train: F)
//   Ad Charge Stack   robots charging in their niches, the lift moving one between floors
//   Ae Frame Gallery  frames posing on turning plinths
//   Af Parts Bazaar   the vendor arm sorting parts from the bins to the counter
//   Ag Exo Fitting    two gantry arms bolting an exosuit together
//   Ah Drone Clinic   drones hovering over the clinic, one waiting on the pad
// Everything sits in its building's kit frame, so the rigs follow wherever kit.ts places it.

type Anchor = { name: string; at: number[]; yaw: number; kind: string; [k: string]: unknown };
type Key = "Aa" | "Ab" | "Ac" | "Ad" | "Ae" | "Af" | "Ag" | "Ah";
const ANCHORS = anchorsJson as unknown as Record<Key, Anchor[]> & { spire: Record<string, number> };

type Ctx = { t: number; dt: number; reduced: boolean; sparks: Sparks };
type Actor = { pose: (c: Ctx) => void; post?: (c: Ctx) => void };

const V = (a: number[] | readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);
const anchor = (key: Key, name: string) => ANCHORS[key]?.find((a) => a.name === name);
const anchorsOf = (key: Key, kind: string) => (ANCHORS[key] ?? []).filter((a) => a.kind === kind);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

function frameOf(key: Key) {
  const p = KIT_PLACED.find((k) => (k.key as string) === key);
  if (!p) return null;
  const m = frameAt(districtCenter(p.district) + p.ds, p.z, 0);
  if (p.flip) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
  return m;
}

// ---------------------------------------------------------------- sparks
/** Weld sparks: tiny additive specks thrown from a tool tip, falling under the ring's gravity. */
class Sparks {
  readonly mesh: THREE.InstancedMesh;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private span: Float32Array;
  private next = 0;
  private r = rng(404);
  private m = new THREE.Matrix4();
  readonly gravity = new THREE.Vector3();
  constructor() {
    const S = ASSEMBLY.sparks;
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    mat.colorNode = uniform(new THREE.Color(S.color).multiplyScalar(S.gain));
    this.mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), mat, S.max);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.renderOrder = 5;
    this.pos = new Float32Array(S.max * 3);
    this.vel = new Float32Array(S.max * 3);
    this.life = new Float32Array(S.max);
    this.span = new Float32Array(S.max).fill(1);
  }

  /** throw `n` sparks from world point `p`, spraying around `up` (world) */
  emit(p: THREE.Vector3, up: THREE.Vector3, n: number) {
    const S = ASSEMBLY.sparks;
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % S.max;
      const sp = this.r.range(S.speed[0], S.speed[1]);
      _w.set(this.r.range(-1, 1), this.r.range(-1, 1), this.r.range(-1, 1)).normalize().addScaledVector(up, 0.9).normalize();
      this.pos.set([p.x, p.y, p.z], i * 3);
      this.vel.set([_w.x * sp, _w.y * sp, _w.z * sp], i * 3);
      this.life[i] = this.span[i] = this.r.range(S.life[0], S.life[1]);
    }
  }

  update(dt: number) {
    const S = ASSEMBLY.sparks;
    const g = this.gravity;
    let n = 0;
    for (let i = 0; i < S.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const o = i * 3;
      this.vel[o] += g.x * dt;
      this.vel[o + 1] += g.y * dt;
      this.vel[o + 2] += g.z * dt;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      const s = S.size * Math.max(0, this.life[i] / this.span[i]);
      this.m.makeScale(s, s, s).setPosition(this.pos[o], this.pos[o + 1], this.pos[o + 2]);
      this.mesh.setMatrixAt(n++, this.m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

/** world position of a rig's joint and the building's up, for sparks */
const tipOf = (rig: Rig, name = "arm_tip") => rig.get(name).getWorldPosition(_v);

// ---------------------------------------------------------------- the district
export class AssemblyLife {
  readonly root = new THREE.Group();
  private pools: Record<string, RigPool> = {};
  private holders: THREE.Object3D[] = [];
  private actors: Actor[] = [];
  private sparks = new Sparks();
  private centre = new THREE.Vector3();
  private up = new THREE.Vector3();
  private t = 0;
  private disposers: (() => void)[] = [];
  private zones: { key: Key; inv: THREE.Matrix4; prompt: NonNullable<AssemblyPrompt> }[] = [];
  private armCtl: ((c: Ctx) => void) | null = null;
  private onAction: Partial<Record<"arm" | "gym" | "drone", () => void>> = {};
  /** the visitor is flying the clinic's drone: the pad stands empty */
  private flying = false;

  constructor(
    scene: THREE.Object3D,
    private reduced: boolean,
  ) {
    const cache = new Map<string, THREE.Material>();
    const pool = (name: string, max: number) => {
      const tpl = scene.getObjectByName(name);
      if (!tpl) return null;
      return (this.pools[name] = new RigPool(tpl, max, this.root, cache));
    };
    pool("rig_arm", 14);
    pool("rig_biped", 32);
    pool("rig_crane", 1);
    pool("rig_carriage", 4);
    pool("rig_liftcar", 1);
    pool("rig_workpiece", 6);
    pool("rig_drone", 3);
    this.disposers.push(() => cache.forEach((m) => m.dispose()));
    this.root.add(this.sparks.mesh);

    const c = districtCenter(ASSEMBLY.district);
    toWorld(c, 0, 0, this.centre);
    this.up.copy(this.centre).negate().setZ(0).normalize();
    this.sparks.gravity.copy(this.up).multiplyScalar(-9.81);

    const build: Record<Key, (h: THREE.Object3D, frame: THREE.Matrix4) => void> = {
      Aa: (h) => this.spire(h),
      Ab: (h, f) => this.armWorks(h, f),
      Ac: (h, f) => this.gymHall(h, f),
      Ad: (h) => this.charge(h),
      Ae: (h) => this.gallery(h),
      Af: (h) => this.bazaar(h),
      Ag: (h) => this.exo(h),
      Ah: (h) => this.clinic(h),
    };
    for (const key of Object.keys(build) as Key[]) {
      const f = frameOf(key);
      if (!f) continue;
      const h = new THREE.Object3D();
      h.matrixAutoUpdate = false;
      h.matrix.copy(f);
      this.holders.push(h);
      build[key](h, f);
    }
  }

  private spawn(name: string, parent: THREE.Object3D) {
    return this.pools[name]?.spawn(parent) ?? null;
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number, camera: THREE.Camera, pilot: boolean, flying = false) {
    this.flying = flying;
    const awake = camera.position.distanceTo(this.centre) < ASSEMBLY.awake;
    this.root.visible = awake;
    if (!awake) {
      if (assemblyHold.active) this.release();
      if (useAssembly.getState().prompt) useAssembly.setState({ prompt: null });
      return;
    }
    dt = Math.min(dt, 0.05);
    this.t += dt;
    const ctx: Ctx = { t: this.t, dt, reduced: this.reduced, sparks: this.sparks };
    this.prompts(pilot);
    for (const a of this.actors) a.pose(ctx);
    this.armCtl?.(ctx);
    for (const h of this.holders) h.updateMatrixWorld(true);
    for (const a of this.actors) a.post?.(ctx);
    for (const p of Object.values(this.pools)) p.sync();
    this.sparks.update(dt);
  }

  /** the F prompt: what the visitor is standing in front of */
  private prompts(pilot: boolean) {
    let hit: AssemblyPrompt = null;
    if (assemblyHold.active) {
      hit = { kind: "arm", label: "Let go of the arm" };
    } else if (pilot) {
      toWorld(probe.s, probe.z, probe.h, _w);
      for (const z of this.zones) {
        _v.copy(_w).applyMatrix4(z.inv);
        const Z = ASSEMBLY.zones[z.key as keyof typeof ASSEMBLY.zones];
        if (_v.x > Z.x[0] && _v.x < Z.x[1] && _v.z > Z.z[0] && _v.z < Z.z[1] && Math.abs(_v.y) < 3) {
          hit = z.prompt;
          break;
        }
      }
    }
    const cur = useAssembly.getState().prompt;
    if (hit?.label !== cur?.label) useAssembly.setState({ prompt: hit });
    if (input.useQueued) {
      input.useQueued = false;
      if (hit) assemblyAction.queued = true;
    }
    if (assemblyAction.queued) {
      assemblyAction.queued = false;
      if (hit) this.onAction[hit.kind]?.();
    }
  }

  release() {
    assemblyHold.active = false;
    useAssembly.setState({ arm: false });
  }

  dispose() {
    if (assemblyHold.active) this.release();
    useAssembly.setState({ prompt: null });
    for (const p of Object.values(this.pools)) p.dispose();
    this.sparks.dispose();
    this.disposers.forEach((d) => d());
  }

  // ================================================================ Ab Arm Works
  private armWorks(h: THREE.Object3D, frame: THREE.Matrix4) {
    const A = ASSEMBLY.armWorks;
    const conv = anchor("Ab", "conveyor");
    if (!conv) return;
    const belt = conv.at[1];
    const half = (conv.length as number) / 2;
    const P = A.piece;
    const top = belt + 0.95 * P; // the part's top face
    const span = A.pieces * A.pitch;
    const cycle = A.move + A.dwell;
    const pieces = Array.from({ length: A.pieces }, () => this.spawn("rig_workpiece", h)).filter(Boolean) as Rig[];
    const px = new Float32Array(A.pieces);

    // the line: q is how far the belt has carried everything
    const line = (t: number) => {
      const n = Math.floor(t / cycle);
      const ph = t - n * cycle;
      const q = (n + (ph < A.move ? smooth(ph / A.move) : 1)) * A.pitch;
      return { ph, q, dwell: ph >= A.move ? ph - A.move : -1 };
    };

    const arms = anchorsOf("Ab", "arm").map((a, k) => {
      const rig = this.spawn("rig_arm", h);
      if (!rig) return null;
      const [xa, ya, za] = a.at;
      const side = Math.sign(za) || 1;
      rig.root.position.set(xa, ya, za);
      rig.root.rotation.y = side < 0 ? Math.PI : 0;
      rig.root.scale.setScalar(A.scale);
      const weld = (A.welders as readonly number[]).includes(k);
      const lean = Math.PI - 0.45;
      const home = new THREE.Vector3(xa, belt + 2.6, side * 1.7);
      const over = new THREE.Vector3(xa, top + 0.6, side * 0.7);
      // the dwell's script: over the part, three points along its near edge, back up
      const pts = [-0.16, 0, 0.16].map((dx, i) => new THREE.Vector3(xa + dx * P * (k % 2 ? -1 : 1), top + 0.02 + (i === 1 ? 0.02 : 0), side * 0.12 * P));
      const act = weld ? "weld" : "spin";
      const script: ArmKey[] = [
        { p: over, lean, dur: 0.9 },
        { p: pts[0], lean, dur: 0.5 },
        { p: pts[0], lean, dur: 0.8, act },
        { p: pts[1], lean, dur: 0.35 },
        { p: pts[1], lean, dur: 0.8, act },
        { p: pts[2], lean, dur: 0.35 },
        { p: pts[2], lean, dur: 0.8, act },
        { p: over, lean, dur: 0.6 },
      ];
      const total = script.reduce((s, k2) => s + k2.dur, 0);
      const drv = new ArmDriver(
        rig,
        () => {
          const L = line(this.t);
          if (L.dwell < 0) return { p: home, lean: Math.PI * 0.7, dur: Math.max(0.05, A.move - L.ph) };
          let acc = 0;
          for (const s of script) {
            if (L.dwell < acc + s.dur) return { ...s, dur: Math.max(0.05, acc + s.dur - L.dwell) };
            acc += s.dur;
          }
          return { p: over, lean, dur: Math.max(0.05, A.dwell - Math.min(L.dwell, total)) };
        },
        home,
      );
      return { rig, drv, side, weld, home };
    }).filter(Boolean) as { rig: Rig; drv: ArmDriver; side: number; weld: boolean; home: THREE.Vector3 }[];

    // ---- the visitor's arm (the one nearest the visitor when they press F)
    const inv = new THREE.Matrix4().copy(frame).invert();
    this.zones.push({ key: "Ab", inv, prompt: { kind: "arm", label: "Take an arm" } });
    let held: (typeof arms)[number] | null = null;
    const target = new THREE.Vector3();
    let contact = 0;
    const flip = KIT_PLACED.find((p) => (p.key as string) === "Ab")?.flip ? -1 : 1;
    this.onAction.arm = () => {
      if (assemblyHold.active) {
        this.release();
        held = null;
        return;
      }
      toWorld(probe.s, probe.z, probe.h, _w).applyMatrix4(inv);
      held = arms.reduce((b, a) => (a.rig.root.position.distanceTo(_w) < b.rig.root.position.distanceTo(_w) ? a : b), arms[0]);
      if (!held) return;
      target.copy(held.drv.p);
      assemblyHold.active = true;
      useAssembly.setState({ arm: true, welds: 0 });
    };
    this.armCtl = (c) => {
      if (!assemblyHold.active || !held) return;
      const C = A.control;
      // the stick moves the tool across the floor relative to the camera; Space/Shift raise and lower
      const mag = Math.min(1, Math.hypot(input.moveX, input.moveY));
      if (mag > 0.05) {
        const dir = view.yaw + Math.atan2(input.moveX, input.moveY);
        target.x += Math.cos(dir) * flip * mag * C.speed * c.dt;
        target.z += Math.sin(dir) * flip * mag * C.speed * c.dt;
      }
      const rise = (input.up ? 1 : 0) - (input.boost ? 1 : 0) + armRise.value;
      target.y = clamp(target.y + clamp(rise, -1, 1) * C.rise * c.dt, C.minY, C.maxY);
      input.hopQueued = false;
      // stay within reach of the base, and never through the belt or a part
      const base = held.rig.root.position;
      _v.set(target.x - base.x, 0, target.z - base.z);
      if (_v.length() > C.reach) _v.setLength(C.reach);
      target.x = base.x + _v.x;
      target.z = base.z + _v.z;
      if (Math.abs(target.z) < 0.9) target.y = Math.max(target.y, belt + 0.1);
      let touching = false;
      for (let i = 0; i < pieces.length; i++) {
        if (Math.abs(target.x - px[i]) < 0.26 * P && Math.abs(target.z) < 0.2 * P && target.y < top + 0.03 && target.y > top - 0.5) {
          target.y = top + 0.01;
          touching = true;
        }
      }
      held.drv.hold(target, Math.PI - 0.35);
      contact = touching ? contact + c.dt : 0;
      held.drv.act = touching ? "weld" : undefined;
      if (touching && Math.floor(contact / 0.3) !== Math.floor((contact - c.dt) / 0.3)) {
        useAssembly.setState((s) => ({ welds: s.welds + 1 }));
      }
    };

    this.actors.push({
      pose: (c) => {
        const L = line(c.t);
        pieces.forEach((p, i) => {
          const x = ((((-span / 2 + i * A.pitch + L.q + span / 2) % span) + span) % span) - span / 2;
          px[i] = x;
          p.root.position.set(x, belt, 0);
          p.root.scale.setScalar(Math.max(1e-3, P * smooth((half - Math.abs(x)) / A.fade)));
        });
        for (const a of arms) if (a !== held || !assemblyHold.active) a.drv.update(c.dt);
      },
      post: (c) => {
        if (c.reduced) return;
        for (const a of arms) {
          if (a.drv.act === "weld") c.sparks.emit(tipOf(a.rig), this.up, 2);
        }
      },
    });
  }

  // ================================================================ Ac Training Gym
  private gymHall(h: THREE.Object3D, frame: THREE.Matrix4) {
    const G = ASSEMBLY.gym;
    const r = rng(77);
    type W = {
      rig: Rig; x0: number; z0: number; len: number; d: number; lat: number; ph: number; q: number; seed: number;
      state: "walk" | "fall" | "down" | "win" | "out" | "in"; timer: number; th: number; om: number; dir: number; pose: Pose;
    };
    const walkers: W[] = [];
    for (const a of anchorsOf("Ac", "walker")) {
      const rig = this.spawn("rig_biped", h);
      if (!rig) continue;
      const w: W = {
        rig, x0: a.at[0], z0: a.at[2], len: (a.length as number) ?? 26, d: r.range(0, 8), lat: 0, ph: r.range(0, 6),
        q: gym.skill, seed: r.range(0, 10), state: "walk", timer: 0, th: 0, om: 0, dir: 0, pose: { ...STAND },
      };
      walkers.push(w);
    }
    const ry = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const qf = new THREE.Quaternion();
    const pivot = new THREE.Vector3();
    const AX = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)];
    const PIV = [new THREE.Vector3(0, 0, -0.16), new THREE.Vector3(0, 0, 0.14), new THREE.Vector3(0.2, 0, 0), new THREE.Vector3(-0.2, 0, 0)];
    const SGN = [-1, 1, -1, 1]; // forward, back, toward +x, toward -x
    const flail = { ...STAND, shL: 0.9, shR: 0.9, abdL: 1.1, abdR: 1.1, elL: 0.6, elR: 0.6, hipL: 0.3, hipR: -0.1, kneeL: -0.4, kneeR: -0.2 };
    const lying = { ...STAND, abdL: 0.5, abdR: 0.4, elL: 0.3, elR: 0.6, hipL: 0.15, hipR: -0.05, kneeL: -0.3, kneeR: -0.1, neckX: 0.2 };

    const reset = (w: W) => {
      w.state = "in";
      w.timer = 0;
      w.d = 0;
      w.lat = 0;
      w.th = 0;
      w.om = 0;
      w.q = clamp(gym.skill + r.range(-0.07, 0.05), 0, 1);
      w.seed = r.range(0, 10);
    };
    const end = (w: W, ok: boolean) => {
      gym.finish(w.d / w.len, ok);
      w.state = ok ? "win" : "fall";
      w.timer = 0;
      if (!ok) {
        w.dir = r.int(0, 3);
        w.th = 0.06;
        w.om = 0.4;
      }
    };

    // the back screen
    const sc = anchor("Ac", "screen");
    if (sc) {
      const [cw, ch] = G.canvas;
      const canvas = document.createElement("canvas");
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext("2d")!;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const mat = new THREE.MeshBasicNodeMaterial();
      mat.colorNode = texture(tex).rgb.mul(1.5);
      const geo = new THREE.PlaneGeometry(sc.w as number, sc.h as number);
      const screen = new THREE.Mesh(geo, mat);
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.matrix.copy(frame);
      screen.position.set(sc.at[0], sc.at[1], sc.at[2] - 0.08);
      screen.rotation.y = Math.PI;
      g.add(screen);
      this.root.add(g);
      let acc = 1;
      this.actors.push({
        pose: (c) => {
          acc += c.dt;
          if (acc < 1 / G.redraw) return;
          acc = 0;
          drawGym(ctx, cw, ch, c.t);
          tex.needsUpdate = true;
        },
      });
      this.disposers.push(() => {
        tex.dispose();
        mat.dispose();
        geo.dispose();
      });
    }

    this.zones.push({ key: "Ac", inv: new THREE.Matrix4().copy(frame).invert(), prompt: { kind: "gym", label: "Train the walkers (x10)" } });
    this.onAction.gym = () => gym.train();

    this.actors.push({
      pose: (c) => {
        gym.step(c.dt);
        for (const w of walkers) {
          w.timer += c.dt;
          const n = wob(c.t, w.seed);
          let scale = 1;
          switch (w.state) {
            case "walk": {
              const v = G.speed[0] + (G.speed[1] - G.speed[0]) * w.q;
              const step = G.step[0] + (G.step[1] - G.step[0]) * w.q;
              w.d += v * c.dt;
              w.ph += (v / (2 * step)) * Math.PI * 2 * c.dt;
              const wb = (1 - w.q) ** 1.3;
              w.lat = clamp(w.lat + wb * 0.35 * n * c.dt, -0.7, 0.7);
              walkPose(w.ph, w.q, wb, n, w.pose);
              const hz = G.hazardFloor + G.hazard * (1 - w.q) ** 2;
              if (w.d >= w.len) end(w, true);
              else if (Math.random() < hz * c.dt && w.timer > 0.6) end(w, false);
              break;
            }
            case "fall": {
              // a rigid topple about the foot's edge: theta'' = g/L sin(theta), one small bounce
              const g = 9.81 / 0.9;
              if (w.th < Math.PI / 2 - 0.08 || w.om > 0.05) {
                w.om += g * Math.sin(w.th) * c.dt;
                w.th += w.om * c.dt;
                if (w.th >= Math.PI / 2 - 0.08) {
                  w.th = Math.PI / 2 - 0.08;
                  w.om = Math.abs(w.om) > 0.6 ? -w.om * 0.22 : 0;
                }
              } else {
                w.state = "down";
                w.timer = 0;
              }
              mixPose(w.pose, flail, Math.min(1, c.dt * 8), w.pose);
              break;
            }
            case "down":
              mixPose(w.pose, lying, Math.min(1, c.dt * 4), w.pose);
              if (w.timer > 1.3) {
                w.state = "out";
                w.timer = 0;
              }
              break;
            case "win":
              mixPose(w.pose, POSES.arms_up, Math.min(1, c.dt * 5), w.pose);
              if (w.timer > 1.6) {
                w.state = "out";
                w.timer = 0;
              }
              break;
            case "out":
              scale = 1 - smooth(w.timer / 0.35);
              if (w.timer > 0.35) reset(w);
              break;
            case "in":
              scale = smooth(w.timer / 0.45);
              mixPose(w.pose, STAND, 1, w.pose);
              if (w.timer > 0.6) {
                w.state = "walk";
                w.timer = 0;
              }
              break;
          }
          applyPose(w.rig, w.pose);
          const R = w.rig.root;
          const fallen = w.state === "fall" || w.state === "down" || (w.state === "out" && w.th > 0);
          qf.copy(ry);
          R.position.set(w.x0 - w.d, 0.12, w.z0 + w.lat);
          if (fallen) {
            const k = w.dir;
            const rot = new THREE.Quaternion().setFromAxisAngle(AX[k], SGN[k] * w.th);
            pivot.copy(PIV[k]);
            _v.copy(pivot).sub(pivot.clone().applyQuaternion(rot)).applyQuaternion(ry);
            R.position.add(_v);
            qf.multiply(rot);
          }
          R.quaternion.copy(qf);
          R.scale.setScalar(Math.max(1e-3, scale));
        }
      },
    });
  }

  // ================================================================ Ad Charge Stack
  private charge(h: THREE.Object3D) {
    const C = ASSEMBLY.charge;
    const docked = anchorsOf("Ad", "docked")
      .map((a, i) => {
        const rig = this.spawn("rig_biped", h);
        if (!rig) return null;
        rig.root.position.copy(V(a.at));
        applyPose(rig, POSES.charge);
        return { rig, seed: i * 1.7 };
      })
      .filter(Boolean) as { rig: Rig; seed: number }[];
    const L = anchor("Ad", "lift");
    const car = L ? this.spawn("rig_liftcar", h) : null;
    const rider = car ? this.spawn("rig_biped", car.root) : null;
    const floors = L ? [0.4, ...Array.from({ length: L.rows as number }, (_, r) => L.at[1] + r * (L.rh as number))] : [];
    let y = floors[1] ?? 0;
    let goal = 1;
    let wait = 0;
    const r = rng(41);
    if (car && L) car.root.position.set(L.at[0], y, L.at[2]);
    if (rider) {
      rider.root.position.set(0, 0.16, 0.2);
      applyPose(rider, STAND);
    }
    const p = { ...STAND };
    this.actors.push({
      pose: (c) => {
        for (const d of docked) {
          // charging: still, the head drifting now and then
          Object.assign(p, POSES.charge);
          p.neckY = 0.25 * wob(c.t * 0.2, d.seed);
          p.neckX = 0.25 + 0.05 * Math.sin(c.t * 0.6 + d.seed);
          applyPose(d.rig, p);
        }
        if (!car || !L) return;
        const to = floors[goal];
        if (Math.abs(to - y) < 1e-3) {
          wait += c.dt;
          if (wait > C.wait) {
            wait = 0;
            let g = goal;
            while (g === goal) g = r.int(0, floors.length - 1);
            goal = g;
          }
        } else {
          const step = Math.sign(to - y) * Math.min(Math.abs(to - y), C.liftSpeed * c.dt * (0.35 + 0.65 * smooth(Math.abs(to - y) / 1.5)));
          y += step;
        }
        car.root.position.y = y;
        if (rider) {
          Object.assign(p, STAND);
          p.neckY = 0.3 * Math.sin(c.t * 0.4);
          applyPose(rider, p);
        }
      },
    });
  }

  // ================================================================ Ae Frame Gallery
  private gallery(h: THREE.Object3D) {
    const G = ASSEMBLY.gallery;
    const SCALE: Record<string, [number, number, number]> = {
      biped: [1, 1, 1],
      biped_heavy: [1.2, 1.04, 1.2],
      biped_slim: [0.85, 1.07, 0.85],
    };
    const order = ["hero", "wave", "tpose", "look", "ready", "stand"];
    const ex = anchorsOf("Ae", "exhibit")
      .map((a, i) => {
        const rig = this.spawn("rig_biped", h);
        if (!rig) return null;
        rig.root.position.copy(V(a.at));
        rig.root.scale.set(...(SCALE[a.model as string] ?? SCALE.biped));
        return { rig, i, pose: { ...STAND } };
      })
      .filter(Boolean) as { rig: Rig; i: number; pose: Pose }[];
    this.actors.push({
      pose: (c) => {
        for (const e of ex) {
          const tt = c.t / G.pose + e.i * 0.37;
          const k = Math.floor(tt);
          const a = POSES[order[(k + e.i) % order.length]];
          const b = POSES[order[(k + e.i + 1) % order.length]];
          mixPose(a, b, smooth((tt - k - 0.78) / 0.22), e.pose);
          applyPose(e.rig, e.pose);
          e.rig.root.rotation.y = Math.sin(c.t * G.spin + e.i) * 0.9;
        }
      },
    });
  }

  // ================================================================ Af Parts Bazaar
  private bazaar(h: THREE.Object3D) {
    const a = anchor("Af", "vendor");
    const rig = a ? this.spawn("rig_arm", h) : null;
    if (!a || !rig) return;
    const [x, y, z] = a.at;
    rig.root.position.set(x, y, z);
    rig.root.scale.setScalar((a.scale as number) ?? ASSEMBLY.bazaar.scale);
    const r = rng(61);
    let pick = true;
    let hold = false;
    const drv: ArmDriver = new ArmDriver(
      rig,
      (): ArmKey => {
        hold = !hold;
        if (!hold) {
          pick = !pick;
          // reach: into a bin on the shelves behind, or down onto the counter in front
          const p = pick
            ? new THREE.Vector3(x + r.range(-2, 2), y + (r.next() < 0.5 ? 0.95 : 2.25), 2.1)
            : new THREE.Vector3(x + r.range(-2.2, 2.2), y + 1.2, -2.35);
          return { p, lean: pick ? Math.PI / 2 : Math.PI - 0.15, dur: 1.3 };
        }
        return { p: drv.p.clone(), lean: drv.lean, dur: 0.6, act: pick ? undefined : "spin" };
      },
      new THREE.Vector3(x, y + 2.0, z - 1),
    );
    this.actors.push({ pose: (c) => drv.update(c.dt) });
  }

  // ================================================================ Ag Exo Fitting Bay
  private exo(h: THREE.Object3D) {
    const E = ASSEMBLY.exo;
    const sa = anchor("Ag", "suit");
    const suit = sa ? this.spawn("rig_biped", h) : null;
    if (suit && sa) {
      suit.root.position.copy(V(sa.at));
      suit.root.scale.setScalar(E.suit);
    }
    const s = E.suit;
    const base = sa ? sa.at[1] : 0.4;
    const fitters = anchorsOf("Ag", "arm_hang")
      .map((a) => {
        const rig = this.spawn("rig_arm", h);
        if (!rig) return null;
        const [x, y, z] = a.at;
        rig.root.position.set(x, y, z);
        rig.root.rotation.x = Math.PI;
        rig.root.scale.setScalar(E.fitters);
        const sd = Math.sign(x) || 1;
        // points on the suit's own side: shoulder, elbow, hip, knee, chest
        const pts = [
          [0.3, 1.45, 0.05], [0.62, 1.45, 0], [0.14, 0.95, -0.1], [0.14, 0.5, -0.12], [0.12, 1.3, -0.18],
        ].map(([px, py, pz]) => new THREE.Vector3(sd * (px * s + 0.12), base + py * s, pz * s - 0.1));
        let i = 0;
        let hold = false;
        const weld = sd < 0;
        const drv = new ArmDriver(
          rig,
          () => {
            hold = !hold;
            if (!hold) {
              i = (i + 1 + (sd > 0 ? 1 : 2)) % pts.length;
              return { p: pts[i], lean: 1.25, dur: 1.4 };
            }
            return { p: pts[i], lean: 1.25, dur: 1.6, act: weld && i % 2 ? "weld" : "spin" };
          },
          new THREE.Vector3(x * 0.8, y - 2, z),
        );
        return { rig, drv };
      })
      .filter(Boolean) as { rig: Rig; drv: ArmDriver }[];
    const p = { ...POSES.tpose };
    this.actors.push({
      pose: (c) => {
        if (suit) {
          p.neckY = 0.2 * Math.sin(c.t * 0.3);
          p.abdL = 1.45 + 0.04 * Math.sin(c.t * 0.7);
          p.abdR = 1.45 + 0.04 * Math.sin(c.t * 0.7 + 1);
          applyPose(suit, p);
        }
        for (const f of fitters) f.drv.update(c.dt);
      },
      post: (c) => {
        if (c.reduced) return;
        for (const f of fitters) if (f.drv.act === "weld") c.sparks.emit(tipOf(f.rig), this.up, 2);
      },
    });
  }

  // ================================================================ Ah Drone Clinic
  private clinic(h: THREE.Object3D) {
    const C = ASSEMBLY.clinic;
    const pad = anchor("Ah", "pad");
    // the flyable quad launches from here (drone/): the pad in ring coordinates, nose to the street
    const placed = KIT_PLACED.find((p) => (p.key as string) === "Ah");
    if (pad && placed) {
      const f = placed.flip ? -1 : 1;
      launch.s = districtCenter(placed.district) + placed.ds + pad.at[0] * f;
      launch.z = placed.z + pad.at[2] * f;
      launch.h = pad.at[1];
      launch.yaw = f > 0 ? -Math.PI / 2 : Math.PI / 2; // facing the boulevard
      launch.set = true;
      this.zones.push({ key: "Ah", inv: new THREE.Matrix4().copy(h.matrix).invert(), prompt: { kind: "drone", label: "Fly the drone" } });
      this.onAction.drone = () => startDrone();
    }
    const drones: { rig: Rig; at: THREE.Vector3; hover: boolean; seed: number }[] = [];
    if (pad) {
      const rig = this.spawn("rig_drone", h);
      if (rig) {
        rig.root.position.set(pad.at[0], pad.at[1] + 0.075 * C.scale, pad.at[2]);
        rig.root.scale.setScalar(C.scale);
        drones.push({ rig, at: V(pad.at), hover: false, seed: 0 });
      }
    }
    anchorsOf("Ah", "hover").forEach((a, i) => {
      const rig = this.spawn("rig_drone", h);
      if (!rig) return;
      rig.root.scale.setScalar(C.scale);
      drones.push({ rig, at: V(a.at), hover: true, seed: 1 + i * 2.3 });
    });
    const last = new THREE.Vector3();
    this.actors.push({
      pose: (c) => {
        for (const d of drones) {
          const R = d.rig.root;
          if (d.hover) {
            const a = c.t * C.rate + d.seed;
            last.copy(R.position);
            R.position.set(d.at.x + Math.sin(a) * C.orbit, d.at.y + 0.18 * Math.sin(c.t * 1.7 + d.seed), d.at.z + Math.cos(a * 0.8) * C.orbit * 0.7);
            // bank into the motion like a real quad: tilt toward where it is going
            const vx = (R.position.x - last.x) / Math.max(c.dt, 1e-3);
            const vz = (R.position.z - last.z) / Math.max(c.dt, 1e-3);
            R.rotation.set(-vz * 0.12, a * 0.3, vx * -0.12);
          }
          if (!d.hover) R.scale.setScalar(this.flying ? 1e-3 : C.scale);
          const spin = d.hover ? C.prop : 0;
          for (let k = 0; k < 4; k++) d.rig.get(`drone_prop${k}`).rotation.y += (k % 2 ? -1 : 1) * spin * c.dt * (c.reduced ? 0.3 : 1);
        }
      },
    });
  }

  // ================================================================ Aa Lattice Spire
  private spire(h: THREE.Object3D) {
    const S = ANCHORS.spire;
    const CL = ASSEMBLY.climbers;
    const radius = (z: number) => S.r0 * Math.exp(-z / S.fall) + S.r_min;
    const slope = (z: number) => (-S.r0 / S.fall) * Math.exp(-z / S.fall);
    const m = new THREE.Matrix4();
    const bx = new THREE.Vector3();
    const by = new THREE.Vector3();
    const bz = new THREE.Vector3();
    const r = rng(17);

    const climbers = anchorsOf("Aa", "climber")
      .map((a, i) => {
        const car = this.spawn("rig_carriage", h);
        if (!car) return null;
        car.root.matrixAutoUpdate = false;
        const arm = this.spawn("rig_arm", car.root);
        if (arm) {
          arm.root.position.set(0.3, 0.88, 0);
          arm.root.scale.setScalar(CL.armScale);
        }
        const sx = a.sx as number;
        const sy = a.sy as number;
        const z0 = CL.range[0] + r.range(0, CL.range[1] - CL.range[0]);
        const st = { car, arm, sx, sy, z: z0, goal: z0, dir: i % 2 ? 1 : -1, work: r.range(0, CL.work), drv: null as ArmDriver | null };
        if (arm) {
          let k = 0;
          const home = new THREE.Vector3(0.3, 1.55, -0.15);
          const spots = [new THREE.Vector3(-0.5, 0.95, 0.5), new THREE.Vector3(0.55, 1.05, 0.45), new THREE.Vector3(-0.1, 1.25, 0.55)];
          st.drv = new ArmDriver(
            arm,
            () => {
              if (st.work <= 0) return { p: home, lean: Math.PI * 0.6, dur: 0.6 };
              k++;
              const p = spots[Math.floor(k / 2) % spots.length];
              return k % 2 ? { p, lean: Math.PI - 0.6, dur: 0.7 } : { p, lean: Math.PI - 0.6, dur: 1.1, act: "weld" };
            },
            home,
          );
        }
        return st;
      })
      .filter(Boolean) as { car: Rig; arm: Rig | null; sx: number; sy: number; z: number; goal: number; dir: number; work: number; drv: ArmDriver | null }[];

    // the crown crane: slings a section between two sides of the platform-2 roof, forever
    const ca = anchor("Aa", "crane");
    const crane = ca ? this.spawn("rig_crane", h) : null;
    const K = ASSEMBLY.crane;
    if (crane && ca) {
      crane.root.position.copy(V(ca.at));
      crane.get("crane_load").rotation.y = Math.PI / 2; // lie across the jib: fits beside the shaft
      crane.get("crane_trolley").position.z = -K.trolley;
    }
    const H = ca ? ca.at[1] : 106;
    const deep = H - K.loadDrop - K.roof;
    const hookY = crane ? crane.get("crane_hook").position.y : 0;
    const tLift = deep / K.hoist;
    const tSlew = Math.PI / K.slew;
    const legs = [tLift, K.dwell, tLift, tSlew];
    const cyc = legs.reduce((s, x) => s + x, 0);
    const theta0 = 0.6;

    this.actors.push({
      pose: (c) => {
        for (const s of climbers) {
          if (s.work > 0) {
            s.work -= c.dt;
            if (s.work <= 0) {
              let g = s.z + s.dir * CL.hop;
              if (g > CL.range[1] || g < CL.range[0]) {
                s.dir = -s.dir;
                g = s.z + s.dir * CL.hop;
              }
              s.goal = g;
            }
          } else {
            const dz = s.goal - s.z;
            s.z += Math.sign(dz) * Math.min(Math.abs(dz), CL.speed * c.dt);
            if (Math.abs(s.goal - s.z) < 1e-3) s.work = CL.work;
          }
          // on the leg's outer corner chord, square to it, facing out
          const R = radius(s.z);
          const dR = slope(s.z);
          by.set(-s.sx * dR, 1, s.sy * dR).normalize();
          _w.set(-s.sx, 0, s.sy).normalize(); // outward
          bz.copy(_w).negate().addScaledVector(by, by.dot(_w)).normalize();
          bx.crossVectors(by, bz);
          m.makeBasis(bx, by, bz).setPosition(-s.sx * R + _w.x * 0.45, s.z, s.sy * R + _w.z * 0.45);
          s.car.root.matrix.copy(m);
          s.drv?.update(c.dt);
        }
        if (!crane) return;
        let t = c.t % (2 * cyc);
        const side = t >= cyc ? 1 : 0;
        t -= side * cyc;
        let d = 0;
        let th = theta0 + side * Math.PI;
        if (t < legs[0]) d = deep * smooth(t / legs[0]);
        else if (t < legs[0] + legs[1]) d = deep;
        else if (t < legs[0] + legs[1] + legs[2]) d = deep * (1 - smooth((t - legs[0] - legs[1]) / legs[2]));
        else th += Math.PI * smooth((t - legs[0] - legs[1] - legs[2]) / legs[3]);
        crane.get("crane_slew").rotation.y = th;
        crane.get("crane_hook").position.y = hookY - d;
        crane.get("crane_cable").scale.y = 1 + d;
        crane.get("crane_hook").rotation.z = 0.02 * Math.sin(c.t * 0.8);
      },
      post: (c) => {
        if (c.reduced) return;
        for (const s of climbers) if (s.arm && s.drv?.act === "weld") c.sparks.emit(tipOf(s.arm), this.up, 2);
      },
    });
  }
}
