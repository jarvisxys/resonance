import * as THREE from "three/webgpu";
import { attribute, exp, float, mix, vec3 } from "three/tsl";

// Lightning for the summon: real-looking strokes, not lines. Each bolt is a jagged fractal channel
// (midpoint displacement, rougher at large scale than small) with forks branching off it; strikes
// flash two to four times down the same channel (the return strokes) and fade; arcs crawl, their
// channel re-made every few hundredths of a second. Drawn as camera-facing ribbons: a white-hot
// core inside a coloured glow, additive, so the bloom does the rest.

/** the most ribbon vertices drawn at once */
const MAX_V = 12000;

type Path = { pts: THREE.Vector3[]; w: number; i: number };
export type BoltOpts = {
  /** glow width (m); the core is a fraction of it */
  width?: number;
  /** seconds it lives */
  life?: number;
  /** how jagged (displacement / length) */
  rough?: number;
  /** subdivision levels (2^depth segments) */
  depth?: number;
  /** forks off the main channel */
  forks?: number;
  /** 0 = white-blue sky lightning, 1 = cyan energy */
  tint?: number;
  /** brightness */
  power?: number;
  /** an arc: re-made every `crawl` seconds (0 = a strike: one channel that re-strikes) */
  crawl?: number;
  /** for crawling arcs: new ends each time it is re-made */
  ends?: (a: THREE.Vector3, b: THREE.Vector3) => void;
};

type Bolt = {
  a: THREE.Vector3;
  b: THREE.Vector3;
  o: Required<Omit<BoltOpts, "ends">> & { ends?: BoltOpts["ends"] };
  paths: Path[];
  born: number;
  made: number;
  strokes: number[];
  seed: number;
};

/** a small seeded random, so a strike's re-strokes keep their channel */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();

/** a jagged channel from a to b */
function channel(a: THREE.Vector3, b: THREE.Vector3, depth: number, rough: number, r: () => number) {
  _d.subVectors(b, a);
  const len = _d.length();
  _d.normalize();
  _u.set(0, 1, 0);
  if (Math.abs(_d.y) > 0.9) _u.set(1, 0, 0);
  _u.cross(_d).normalize();
  _v.crossVectors(_d, _u).normalize();
  let pts = [a.clone(), b.clone()];
  let amp = len * rough;
  for (let l = 0; l < depth; l++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const m = pts[i].clone().add(pts[i + 1]).multiplyScalar(0.5);
      m.addScaledVector(_u, (r() - 0.5) * 2 * amp).addScaledVector(_v, (r() - 0.5) * 2 * amp);
      next.push(m, pts[i + 1]);
    }
    pts = next;
    amp *= 0.52;
  }
  return pts;
}

export class Lightning {
  readonly mesh: THREE.Mesh;
  private bolts: Bolt[] = [];
  private geo = new THREE.BufferGeometry();
  private pos = new Float32Array(MAX_V * 3);
  private edge = new Float32Array(MAX_V * 3);
  private index = new Uint32Array(MAX_V * 3);
  private mat: THREE.MeshBasicNodeMaterial;
  private seed = 1;
  private side = new THREE.Vector3();
  private tan = new THREE.Vector3();
  private toCam = new THREE.Vector3();
  private local = new THREE.Vector3();

  constructor() {
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aEdge", new THREE.BufferAttribute(this.edge, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(new THREE.BufferAttribute(this.index, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    // across the ribbon (-1..1): a white-hot core inside a coloured glow; brightness; tint
    const e = attribute("aEdge", "vec3");
    const v = e.x.abs();
    const core = exp(v.mul(v).mul(-60));
    const glow = exp(v.mul(v).mul(-5)).mul(0.55);
    const sky = vec3(0.55, 0.68, 1.0);
    const energy = vec3(0.25, 0.85, 1.0);
    const tint = mix(sky, energy, e.z);
    m.colorNode = vec3(1, 1, 1).mul(core.mul(6)).add(tint.mul(glow).mul(2.4)).mul(e.y);
    m.opacityNode = float(1);
    this.mat = m;
    this.mesh = new THREE.Mesh(this.geo, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** a strike from a to b (a copy is kept) */
  strike(a: THREE.Vector3, b: THREE.Vector3, opts: BoltOpts = {}) {
    const o = {
      width: 2.4,
      life: 0.55,
      rough: 0.16,
      depth: 7,
      forks: 4,
      tint: 0,
      power: 1,
      crawl: 0,
      ...opts,
    };
    const born = this.now;
    // return strokes: down the same channel two to four times in the first ~third of a second
    const strokes = [0];
    if (!o.crawl) {
      const n = 1 + Math.floor(Math.random() * 3);
      for (let k = 0; k < n; k++) strokes.push(strokes[strokes.length - 1] + 0.05 + Math.random() * 0.07);
    }
    const bolt: Bolt = { a: a.clone(), b: b.clone(), o, paths: [], born, made: -1, strokes, seed: this.seed++ * 7919 };
    this.make(bolt);
    this.bolts.push(bolt);
    return bolt;
  }

  /** an electric arc that crawls (re-made every `crawl` seconds) for `life` seconds */
  arc(a: THREE.Vector3, b: THREE.Vector3, opts: BoltOpts = {}) {
    return this.strike(a, b, { width: 0.5, life: 0.4, rough: 0.22, depth: 5, forks: 2, tint: 1, crawl: 0.045, ...opts });
  }

  private now = 0;

  private make(bolt: Bolt) {
    const o = bolt.o;
    if (o.crawl && o.ends) o.ends(bolt.a, bolt.b);
    // strikes keep their channel (one seed); arcs re-roll it each time
    const r = rng(o.crawl ? this.seed++ * 31 : bolt.seed);
    const main = channel(bolt.a, bolt.b, o.depth, o.rough, r);
    if (!o.crawl && bolt.made >= 0) {
      // a re-stroke: the same channel, shivered a little
      const amp = bolt.a.distanceTo(bolt.b) * 0.004;
      for (const p of main) p.set(p.x + (Math.random() - 0.5) * amp, p.y + (Math.random() - 0.5) * amp, p.z + (Math.random() - 0.5) * amp);
    }
    const paths: Path[] = [{ pts: main, w: o.width, i: 1 }];
    const n = main.length;
    for (let f = 0; f < o.forks; f++) {
      const k = Math.floor(n * (0.08 + r() * 0.62));
      const from = main[k];
      const dir = main[Math.min(n - 1, k + 2)].clone().sub(from).normalize();
      // bend away from the channel and on toward the end, shorter the further down it starts
      const away = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      dir.addScaledVector(away, 0.6 + r() * 0.7).normalize();
      const len = bolt.a.distanceTo(bolt.b) * (1 - k / n) * (0.22 + r() * 0.3);
      const to = from.clone().addScaledVector(dir, len);
      const fork = channel(from, to, Math.max(2, o.depth - 2), o.rough * 1.2, r);
      paths.push({ pts: fork, w: o.width * 0.5, i: 0.45 + r() * 0.2 });
      if (r() < 0.4 && fork.length > 4) {
        const k2 = Math.floor(fork.length * (0.3 + r() * 0.4));
        const d2 = fork[k2].clone().sub(from).normalize().addScaledVector(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5), 1.2).normalize();
        const sub = channel(fork[k2], fork[k2].clone().addScaledVector(d2, len * 0.4), Math.max(2, o.depth - 3), o.rough * 1.3, r);
        paths.push({ pts: sub, w: o.width * 0.3, i: 0.3 });
      }
    }
    bolt.paths = paths;
    bolt.made = this.now;
  }

  /** brightness of a bolt now: flashing on each stroke, then fading */
  private level(b: Bolt) {
    const age = this.now - b.born;
    const o = b.o;
    if (o.crawl) {
      const fade = Math.min(1, age / 0.04) * Math.min(1, (o.life - age) / 0.12);
      return Math.max(0, fade) * (0.65 + Math.random() * 0.5) * o.power;
    }
    let l = 0;
    for (const s of b.strokes) if (age >= s) l = Math.max(l, Math.exp(-(age - s) / 0.045) * (s === 0 ? 1 : 0.8));
    // a dim channel glowing between strokes, then gone
    const tail = Math.max(0, 1 - age / o.life) * 0.18;
    return (l + tail) * o.power;
  }

  /** the brightest strike flashing right now (for the screen's flash), 0..1+ */
  flash = 0;

  /** advance and rebuild the ribbons; camera position in world, the group's world matrix */
  update(now: number, camWorld: THREE.Vector3, groupMatrixInv: THREE.Matrix4) {
    this.now = now;
    this.bolts = this.bolts.filter((b) => now - b.born < b.o.life);
    this.local.copy(camWorld).applyMatrix4(groupMatrixInv);
    let nv = 0;
    let ni = 0;
    this.flash = 0;
    for (const b of this.bolts) {
      const age = now - b.born;
      if (b.o.crawl) {
        if (now - b.made >= b.o.crawl) this.make(b);
      } else if (b.strokes.some((s, k) => k > 0 && age >= s && b.made - b.born < s)) this.make(b);
      const lv = this.level(b);
      if (!b.o.crawl) this.flash = Math.max(this.flash, lv);
      if (lv < 0.01) continue;
      for (const p of b.paths) {
        const n = p.pts.length;
        if (nv + n * 2 > MAX_V) break;
        const base = nv;
        for (let i = 0; i < n; i++) {
          const pt = p.pts[i];
          const prev = p.pts[Math.max(0, i - 1)];
          const next = p.pts[Math.min(n - 1, i + 1)];
          this.tan.subVectors(next, prev).normalize();
          this.toCam.subVectors(this.local, pt).normalize();
          this.side.crossVectors(this.tan, this.toCam);
          if (this.side.lengthSq() < 1e-6) this.side.set(1, 0, 0);
          // tapering toward the channel's end
          const taper = 1 - (i / (n - 1)) * 0.55;
          this.side.normalize().multiplyScalar((p.w * taper) / 2);
          const br = lv * p.i * (0.75 + 0.25 * taper);
          for (const sgn of [-1, 1]) {
            this.pos[nv * 3] = pt.x + this.side.x * sgn;
            this.pos[nv * 3 + 1] = pt.y + this.side.y * sgn;
            this.pos[nv * 3 + 2] = pt.z + this.side.z * sgn;
            this.edge[nv * 3] = sgn;
            this.edge[nv * 3 + 1] = br;
            this.edge[nv * 3 + 2] = b.o.tint;
            nv++;
          }
        }
        for (let i = 0; i < n - 1; i++) {
          const v0 = base + i * 2;
          this.index.set([v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2], ni);
          ni += 6;
        }
      }
    }
    const pa = this.geo.getAttribute("position") as THREE.BufferAttribute;
    const ea = this.geo.getAttribute("aEdge") as THREE.BufferAttribute;
    const ia = this.geo.getIndex() as THREE.BufferAttribute;
    pa.clearUpdateRanges();
    ea.clearUpdateRanges();
    ia.clearUpdateRanges();
    pa.addUpdateRange(0, Math.max(3, nv * 3));
    ea.addUpdateRange(0, Math.max(3, nv * 3));
    ia.addUpdateRange(0, Math.max(3, ni));
    pa.needsUpdate = ea.needsUpdate = ia.needsUpdate = true;
    this.geo.setDrawRange(0, ni);
  }

  get active() {
    return this.bolts.length;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
