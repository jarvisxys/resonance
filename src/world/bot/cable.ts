import * as THREE from "three/webgpu";

// The pink patch cable from the body's OUT jack to the head's jack, as a real wire.
//
// It is a chain of particles (verlet) pinned at both plugs. A soft "shape memory"
// pulls each particle back toward the cable's modelled arc, stiff near the plugs and
// loose in the middle, so it keeps its designed shape but swings, lags and settles
// when the Probe accelerates, brakes, turns, hops or nods. The simulation runs in the
// bot's own frame, with the frame's acceleration and turning added as inertia, so it
// behaves the same in the world and on the studio treadmill.

/** Centreline of the modelled cable, in the Probe node's space (glTF axes). */
const REST: [number, number, number][] = [
  [0.045, -0.108, -0.207],
  [0.0473, -0.1022, -0.2252],
  [0.0505, -0.0886, -0.2452],
  [0.0533, -0.0696, -0.2609],
  [0.0561, -0.0404, -0.2756],
  [0.0575, -0.0078, -0.2861],
  [0.0571, 0.0264, -0.2934],
  [0.0548, 0.0627, -0.2977],
  [0.0503, 0.1015, -0.2994],
  [0.0437, 0.1436, -0.2985],
  [0.0348, 0.1889, -0.2944],
  [0.0235, 0.2373, -0.2843],
  [0.0126, 0.2779, -0.2701],
  [0, 0.32, -0.249],
];
const N = REST.length;
const RADIUS = 0.0052;
const SEG = 44;
const RAD = 8;
const GRAVITY = 2.2; // the arc is self-supporting; this only adds a little droop
const DAMP = 0.965;
const ITER = 6;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export type CableFrame = {
  /** acceleration of the bot's frame (forward, up, right), m/s^2 */
  accF: number;
  accUp: number;
  accR: number;
  /** heading change, rad/s (+ = turning right) */
  turn: number;
};

export class PatchCable {
  readonly mesh: THREE.Mesh;
  private geo: THREE.TubeGeometry;
  private curve: THREE.CatmullRomCurve3;
  private rest = REST.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  /** 0 = rides with the body, 1 = with the head */
  private w = REST.map(([, y]) => smooth(-0.04, 0.3, y));
  private stiff = REST.map((_, i) => (i <= 1 || i >= N - 2 ? 500 : 26 + 30 * Math.abs(i / (N - 1) - 0.5) * 2));
  private pos = REST.map(() => new THREE.Vector3());
  private prev = REST.map(() => new THREE.Vector3());
  private tgt = REST.map(() => new THREE.Vector3());
  private len = new Float32Array(N - 1);
  private ready = false;
  private headRestInv = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private a = new THREE.Vector3();

  constructor(material: THREE.Material, headRest: THREE.Matrix4 | null) {
    if (headRest) this.headRestInv.copy(headRest).invert();
    this.curve = new THREE.CatmullRomCurve3(this.rest.map((p) => p.clone()), false, "centripetal");
    this.geo = new THREE.TubeGeometry(this.curve, SEG, RADIUS, RAD, false);
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = "patch_cable_live";
  }

  /**
   * @param head    the head node's current local matrix (relative to the Probe node), or null
   * @param toLocal Probe node space -> the space this mesh lives in
   */
  update(dt: number, head: THREE.Matrix4 | null, toLocal: THREE.Matrix4, f: CableFrame, still: boolean) {
    // where the modelled cable would be right now: the head end follows the head
    const delta = head ? this.m.multiplyMatrices(head, this.headRestInv) : null;
    for (let i = 0; i < N; i++) {
      const t = this.tgt[i].copy(this.rest[i]);
      if (delta && this.w[i] > 0) t.lerp(this.v.copy(this.rest[i]).applyMatrix4(delta), this.w[i]);
      t.applyMatrix4(toLocal);
    }
    for (let i = 0; i < N - 1; i++) this.len[i] = this.tgt[i].distanceTo(this.tgt[i + 1]);

    if (!this.ready || still) {
      for (let i = 0; i < N; i++) {
        this.pos[i].copy(this.tgt[i]);
        this.prev[i].copy(this.tgt[i]);
      }
      this.ready = true;
    } else {
      const steps = 2;
      const h = Math.min(dt, 1 / 30) / steps;
      // inertia: the frame accelerates and turns under the cable
      this.a.set(-f.accF, -f.accUp - GRAVITY, -f.accR).multiplyScalar(h * h);
      const rot = f.turn * h;
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      for (let k = 0; k < steps; k++) {
        for (let i = 0; i < N; i++) {
          const p = this.pos[i];
          const q = this.prev[i];
          if (i === 0 || i === N - 1) {
            p.copy(this.tgt[i]);
            q.copy(this.tgt[i]);
            continue;
          }
          // the frame yaws: world-fixed points appear to turn the other way
          rotY(p, c, s);
          rotY(q, c, s);
          this.v.subVectors(p, q).multiplyScalar(DAMP);
          q.copy(p);
          p.add(this.v)
            .add(this.a)
            .addScaledVector(this.v.subVectors(this.tgt[i], p), Math.min(0.9, this.stiff[i] * h * h));
        }
        // keep the wire's length
        for (let it = 0; it < ITER; it++) {
          for (let i = 0; i < N - 1; i++) {
            const p0 = this.pos[i];
            const p1 = this.pos[i + 1];
            this.v.subVectors(p1, p0);
            const d = this.v.length() || 1e-6;
            const diff = (d - this.len[i]) / d;
            const pin0 = i === 0;
            const pin1 = i + 1 === N - 1;
            if (pin0 && pin1) continue;
            const k0 = pin0 ? 0 : pin1 ? 1 : 0.5;
            const k1 = pin1 ? 0 : pin0 ? 1 : 0.5;
            p0.addScaledVector(this.v, diff * k0);
            p1.addScaledVector(this.v, -diff * k1);
          }
        }
      }
    }
    this.rebuild();
  }

  /** Rewrites the tube around the particles in place (same layout as TubeGeometry). */
  private rebuild() {
    const pts = this.curve.points;
    for (let i = 0; i < N; i++) pts[i].copy(this.pos[i]);
    const frames = this.curve.computeFrenetFrames(SEG, false);
    const position = this.geo.getAttribute("position") as THREE.BufferAttribute;
    const normal = this.geo.getAttribute("normal") as THREE.BufferAttribute;
    const P = this.v;
    const n = this.a.clone();
    let k = 0;
    for (let i = 0; i <= SEG; i++) {
      this.curve.getPointAt(i / SEG, P);
      const Nn = frames.normals[i];
      const B = frames.binormals[i];
      for (let j = 0; j <= RAD; j++) {
        const ang = (j / RAD) * Math.PI * 2;
        const sn = Math.sin(ang);
        const cs = -Math.cos(ang);
        n.set(cs * Nn.x + sn * B.x, cs * Nn.y + sn * B.y, cs * Nn.z + sn * B.z).normalize();
        normal.setXYZ(k, n.x, n.y, n.z);
        position.setXYZ(k, P.x + RADIUS * n.x, P.y + RADIUS * n.y, P.z + RADIUS * n.z);
        k++;
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
  }
}

function rotY(p: THREE.Vector3, c: number, s: number) {
  const x = p.x * c + p.z * s;
  const z = -p.x * s + p.z * c;
  p.x = x;
  p.z = z;
}
