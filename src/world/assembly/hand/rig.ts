import * as THREE from "three/webgpu";
import { RADIUS } from "../../ring/geometry";
import data from "./hand.json";
import { FINGERS, type HandState, type Pose } from "./motion";
import pack from "./rig.json";

// The giant hand's skeleton, built from the same numbers as the Blender model (hand.json). Blender's frame has Z
// up, the site's Y up: a point (x, y, z) there is (x, z, -y) here, and a turn about Blender's Y is one about -Z.
//
// Every part of the model rides on one of these bones (each whole, so a vertex has one bone): `matrices`, in the
// order of rig.json, is what the surfaces' shader reads. The rams are two bones each, barrel and rod, that always
// aim at one another; the hatch's doors slide round the ring; the five wrist hoses are laid anew as it bends.

const D = Math.PI / 180;
type V3 = readonly number[];

const at = (v: V3, out = new THREE.Vector3()) => out.set(v[0], v[2], -v[1]);
/** a frame given by its columns in Blender's axes, as a quaternion here */
function turn(m: V3[]) {
  const c = (k: number) => at([m[0][k], m[1][k], m[2][k]]);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(c(0), c(2), c(1).negate()));
}

const AIM = new THREE.Vector3(0, 0, -1); // a ram's own axis: Blender's +Y
const H = data.hoses;
/** how far the doors slide (m, along the ring) and the bridge (m, toward the palm): hatch.py */
const SLIDE = { door_L: -6.3, door_R: 5.7, bridge: 4.12 };
/** Blender's names for two frames the bones call otherwise */
const FRAME: Record<string, string> = { column_frame: "column", arm_frame: "arm" };

export class HandRig {
  readonly root = new THREE.Group();
  readonly bones = new Map<string, THREE.Bone>();
  /** where every bone stands, in the hatch's frame, in the order of rig.json */
  readonly matrices: THREE.Matrix4[];
  private listed: (THREE.Bone | null)[];
  private rams: { a: THREE.Bone; b: THREE.Bone }[] = [];
  private roll = at(data.thumb.roll).normalize();
  private pa = new THREE.Vector3();
  private pb = new THREE.Vector3();
  private q = new THREE.Quaternion();

  constructor() {
    const bone = (name: string, parent: string | null, p: V3 = [0, 0, 0]) => {
      const b = new THREE.Bone();
      b.name = name;
      at(p, b.position);
      (parent ? this.bones.get(parent)! : this.root).add(b);
      this.bones.set(name, b);
      return b;
    };
    bone("lift", null, [0, data.armY, 0]);
    bone("turn", "lift");
    bone("wrist", "turn");
    bone("column", "turn").rotation.x = 90 * D;
    bone("arm", "lift").rotation.x = 90 * D;
    for (const n of FINGERS) {
      const f = data.fingers[n];
      bone(`spread_${n}`, "wrist", f.at);
      bone(`mcp_${n}`, `spread_${n}`);
      bone(`pip_${n}`, `mcp_${n}`, [0, f.L[0], 0]);
      bone(`dip_${n}`, `pip_${n}`, [0, f.L[1], 0]);
      bone(`line_${n}`, "wrist", f.at).rotation.y = -f.splay * D;
    }
    const t = data.thumb;
    bone("troll", "wrist", t.at);
    bone("thumb_base", "troll").quaternion.copy(turn(t.base));
    bone("tcmc", "thumb_base");
    bone("ttwist", "tcmc");
    bone("tmcp", "ttwist", [0, t.L[0], 0]);
    bone("tip", "tmcp", [0, t.L[1], 0]);
    for (const r of pack.pins) {
      const pin = (q: (string | number[])[]) => [FRAME[q[0] as string] ?? (q[0] as string), q[1] as number[]] as const;
      const [pa, a] = pin(r.a);
      const [pb, b] = pin(r.b);
      this.rams.push({ a: bone(`${r.name}_barrel`, pa, a), b: bone(`${r.name}_rod`, pb, b) });
    }
    for (const n of ["door_L", "door_R", "bridge"]) bone(n, null);
    this.listed = pack.bones.map((n) => this.bones.get(n) ?? null);
    this.matrices = pack.bones.map((_, i) => this.listed[i]?.matrixWorld ?? new THREE.Matrix4());
  }

  /** a door runs round the ring: a turn about its axis, which lies RADIUS above the deck */
  private slide(name: "door_L" | "door_R", k: number) {
    const a = (SLIDE[name] * k) / RADIUS;
    const b = this.bones.get(name)!;
    b.position.set(RADIUS * Math.sin(a), RADIUS * (1 - Math.cos(a)), 0);
    b.rotation.z = a;
  }

  setHand(p: Pose) {
    const B = this.bones;
    for (const n of FINGERS) {
      const [sp, m, i, d] = p[n];
      B.get(`spread_${n}`)!.rotation.y = -(data.fingers[n].splay + sp) * D;
      B.get(`mcp_${n}`)!.rotation.x = -m * D;
      B.get(`pip_${n}`)!.rotation.x = -i * D;
      B.get(`dip_${n}`)!.rotation.x = -d * D;
    }
    const [ro, c, tw, m, i] = p.thumb;
    B.get("troll")!.quaternion.setFromAxisAngle(this.roll, -ro * D);
    B.get("tcmc")!.rotation.x = -c * D;
    B.get("ttwist")!.rotation.z = -tw * D;
    B.get("tmcp")!.rotation.x = -m * D;
    B.get("tip")!.rotation.x = -i * D;
  }

  /** the whole state; rams follow */
  set(s: HandState) {
    this.setHand(s.hand);
    this.bones.get("lift")!.position.y = s.lift;
    this.bones.get("turn")!.rotation.y = s.yaw * D;
    this.bones.get("wrist")!.rotation.x = (90 + s.pitch) * D;
    this.slide("door_L", s.door);
    this.slide("door_R", s.door);
    this.bones.get("bridge")!.position.z = SLIDE.bridge * s.bridge;
    this.aim();
  }

  /** barrel and rod point at each other, turning the short way from their rest (as Blender's damped track) */
  private aim() {
    this.root.updateMatrixWorld(true);
    for (const { a, b } of this.rams) {
      a.getWorldPosition(this.pa);
      b.getWorldPosition(this.pb);
      for (const [o, to] of [[a, this.pb], [b, this.pa]] as const) {
        const from = o === a ? this.pa : this.pb;
        const dir = to.clone().sub(from).normalize();
        o.parent!.getWorldQuaternion(this.q).invert();
        o.quaternion.setFromUnitVectors(AIM, dir.applyQuaternion(this.q));
        o.updateMatrixWorld(true);
      }
    }
  }
}

/** where a wrist hose runs at a bend of the wrist: points (x, y, z) in Blender's axes of the column (arm.py hose_path) */
export function hosePath(x: number, pitch: number): V3[] {
  const c = Math.cos(pitch * D);
  const s = Math.sin(pitch * D);
  const rot = (y: number, z: number): [number, number] => [y * c - z * s, y * s + z * c];
  const [sy, sz] = H.socket;
  const a = rot(sy + 0.14, sz + 0.02);
  const b = rot(sy, sz);
  const f0 = Math.atan2(b[1], b[0]);
  const f1 = -102 * D;
  const r0 = Math.hypot(b[0], b[1]);
  const r1 = 1.13 + 0.05 * Math.cos(x * 7);
  const k = Math.max(3, Math.trunc((f0 - f1) / 0.32));
  const p: [number, number][] = [a, b];
  for (let i = 1; i <= k; i++) {
    const t = i / k;
    const f = f0 + (f1 - f0) * t;
    const r = r0 + (r1 - r0) * Math.min(1, t * 1.6) + 0.05 * Math.sin(Math.PI * t);
    p.push([r * Math.cos(f), r * Math.sin(f)]);
  }
  const [py, pz] = H.port;
  const e = p[p.length - 1];
  p.push([(e[0] + py) / 2 - 0.02, (e[1] + pz) / 2 - 0.02], [py + 0.02, pz], [py - 0.16, pz]);
  return p.map(([y, z], i) => [x + 0.03 * Math.sin(i * 1.3 + x * 5), y, z]);
}

/** the five hoses as one mesh in the column's frame; bend() lays them anew when the wrist has moved */
export class Hoses {
  static readonly RINGS = 40;
  static readonly SIDES = 7;
  readonly geometry = new THREE.BufferGeometry();
  private last = NaN;
  private curve = new THREE.CatmullRomCurve3([], false, "catmullrom", 0.5);

  constructor() {
    const { RINGS: R, SIDES: S } = Hoses;
    const n = H.x.length * R * S;
    for (const k of ["position", "normal"]) this.geometry.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    H.x.forEach((_, h) => {
      for (let i = 0; i < R - 1; i++)
        for (let j = 0; j < S; j++) {
          const o = h * R * S;
          const [a, b] = [o + i * S + j, o + i * S + ((j + 1) % S)];
          idx.push(a, b, b + S, a, b + S, a + S);
        }
    });
    this.geometry.setIndex(idx);
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
  }

  bend(pitch: number) {
    if (Math.abs(pitch - this.last) < 0.15) return;
    this.last = pitch;
    const { RINGS: R, SIDES: S } = Hoses;
    const P = this.geometry.getAttribute("position") as THREE.BufferAttribute;
    const N = this.geometry.getAttribute("normal") as THREE.BufferAttribute;
    const side = new THREE.Vector3(1, 0, 0);
    const p = new THREE.Vector3();
    const t = new THREE.Vector3();
    const u = new THREE.Vector3();
    const w = new THREE.Vector3();
    H.x.forEach((x, h) => {
      this.curve.points = hosePath(x, pitch).map((v) => at(v));
      for (let i = 0; i < R; i++) {
        this.curve.getPoint(i / (R - 1), p);
        this.curve.getTangent(i / (R - 1), t);
        u.copy(side).addScaledVector(t, -side.dot(t)).normalize();
        w.crossVectors(t, u);
        for (let j = 0; j < S; j++) {
          const a = (j / S) * Math.PI * 2;
          const k = (h * R + i) * S + j;
          const [c, s] = [Math.cos(a), Math.sin(a)];
          const n = [u.x * c + w.x * s, u.y * c + w.y * s, u.z * c + w.z * s];
          N.setXYZ(k, n[0], n[1], n[2]);
          // (packed as the model is)
          P.setXYZ(k, (p.x + n[0] * H.r) / pack.scale, (p.y + n[1] * H.r) / pack.scale, (p.z + n[2] * H.r) / pack.scale);
        }
      }
    });
    P.needsUpdate = N.needsUpdate = true;
  }
}
