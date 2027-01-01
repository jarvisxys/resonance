import * as THREE from "three/webgpu";
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  cos,
  exp,
  float,
  ivec2,
  max,
  mix,
  modelViewMatrix,
  normalize,
  positionGeometry,
  positionView,
  select,
  sin,
  smoothstep,
  texture,
  textureLoad,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { fontOf } from "../foundry/media";
import { noiseTexture } from "../portal/fx/noise";
import { COMMS } from "./config";

// Light and words flying along a path in space. A path is a row of points with a radius, kept in a
// small texture the GPU reads: everything here is flown by the vertex shader from a handful of fixed
// random numbers, so nothing is written per frame but a clock.
//
//   Motes  streaks of light winding round the path, each drawn along the way it moves on screen
//   Words  the visitor's own words, in reading order, facing the camera, until distance turns them
//          into light among the rest
//   Shaft  the glow they leave in the air: no edge (it fades where it turns away from the eye), torn
//          into threads by noise streaming along it

type F = THREE.Node<"float">;
type V3n = THREE.Node<"vec3">;

const COLS = 64;
const c3 = (hex: string) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/** rows of points (world) with a radius in w */
export class Paths {
  readonly tex: THREE.DataTexture;
  private data: Float32Array;

  constructor(readonly rows: number) {
    this.data = new Float32Array(COLS * rows * 4);
    this.tex = new THREE.DataTexture(this.data, COLS, rows, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true;
  }

  /** a smooth path through points, evenly spaced; radius(u) along it */
  set(row: number, pts: THREE.Vector3[], radius: (u: number) => number) {
    const p = new THREE.CatmullRomCurve3(pts, false, "centripetal").getSpacedPoints(COLS - 1);
    for (let i = 0; i < COLS; i++) this.data.set([p[i].x, p[i].y, p[i].z, radius(i / (COLS - 1))], (row * COLS + i) * 4);
    this.tex.needsUpdate = true;
  }

  /** where a row first goes through the plane z (running toward -z): how far along it (0..1), and the place */
  through(row: number, z: number) {
    const at = (i: number) => this.data.subarray((row * COLS + i) * 4, (row * COLS + i) * 4 + 3);
    for (let i = 1; i < COLS; i++) {
      const [a, b] = [at(i - 1), at(i)];
      if (a[2] < z || b[2] >= z) continue;
      const k = (a[2] - z) / (a[2] - b[2]);
      return { u: (i - 1 + k) / (COLS - 1), x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k };
    }
    return null;
  }

  /** the point and radius at u (0..1) of a row */
  at(u: F, row: F) {
    const f = u.clamp(0, 1).mul(COLS - 1);
    const i = f.floor().min(COLS - 2);
    const y = row.toInt();
    const a = textureLoad(this.tex, ivec2(i.toInt(), y));
    const b = textureLoad(this.tex, ivec2(i.toInt().add(1), y));
    return mix(a, b, f.sub(i)) as unknown as THREE.Node<"vec4">;
  }

  /** a place round the path: at angle a, r of its radius out; and which way is out */
  round(u: F, row: F, a: F, r: F): { pos: V3n; out: V3n } {
    const p = this.at(u, row);
    const way = normalize(this.at(u.add(0.012), row).xyz.sub(this.at(u.sub(0.012), row).xyz));
    const side = normalize(way.cross(vec3(0.5, -0.6, 0.6)));
    const up = side.cross(way);
    const out = side.mul(cos(a)).add(up.mul(sin(a)));
    return { pos: p.xyz.add(out.mul(p.w.mul(r))), out };
  }

  dispose() {
    this.tex.dispose();
  }
}

const quads = (n: number) => {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.getAttribute("position"));
  geo.setAttribute("uv", quad.getAttribute("uv"));
  geo.instanceCount = n;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geo;
};

const glowing = () => new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
/** out of sight */
const GONE = vec4(0, 0, -2, 1);

type MotesOpts = {
  n: number;
  /** seconds one takes along the whole path; how it gathers speed (1 steady, 2 and up: slow to start) */
  travel: number;
  ease: number;
  /** thickness (m), and the least it may shrink to with distance (of the distance) */
  size: number;
  least: number;
  /** how far behind it its streak reaches (s), turns it winds round the path */
  trail: number;
  twist: number;
  bright: number;
};

export class Motes {
  readonly mesh: THREE.Mesh;
  /** seconds since it started (below 0: nothing), and when it stops sending more */
  readonly time = uniform(-1);
  readonly stop = uniform(1e6);
  readonly level = uniform(1);
  private geo: THREE.InstancedBufferGeometry;
  private mat = glowing();

  constructor(paths: Paths, o: MotesOpts) {
    const geo = quads(o.n);
    const a = new Float32Array(o.n * 4);
    const b = new Float32Array(o.n * 2);
    for (let i = 0; i < o.n; i++) {
      // birth in the cycle, angle, how far out (most near the edge, some at the heart), chance
      a.set([(i + Math.random()) / o.n, Math.random() * Math.PI * 2, Math.pow(Math.random(), 0.6), Math.random()], i * 4);
      b.set([i % paths.rows, Math.random()], i * 2);
    }
    geo.setAttribute("aM", new THREE.InstancedBufferAttribute(a, 4));
    geo.setAttribute("aN", new THREE.InstancedBufferAttribute(b, 2));
    this.geo = geo;
    const aM = attribute("aM", "vec4");
    const aN = attribute("aN", "vec2");
    // each goes again and again while the stream runs, at its own pace
    const travel = float(o.travel).mul(aN.y.mul(0.5).add(0.8));
    const since = this.time.sub(aM.x.mul(travel));
    const born = since.div(travel).floor().mul(travel).add(aM.x.mul(travel));
    const alive = since.greaterThanEqual(0).and(born.lessThanEqual(this.stop));
    const age = this.time.sub(born);
    const u = age.div(travel);
    const along = (x: F) => x.clamp(0, 1).pow(o.ease);
    const turn = (s: F) => aM.y.add(s.mul(o.twist * Math.PI * 2).mul(aM.w.mul(0.6).add(0.7)));
    const s1 = along(u);
    const s0 = along(u.sub(float(o.trail / o.travel).mul(aM.w.mul(0.8).add(0.5))));
    const head = modelViewMatrix.mul(vec4(paths.round(s1, aN.x, turn(s1), aM.z).pos, 1)).xyz;
    const tail = modelViewMatrix.mul(vec4(paths.round(s0, aN.x, turn(s0), aM.z).pos, 1)).xyz;
    const q = positionGeometry.xy;
    const k = q.x.mul(0.5).add(0.5);
    const mid = mix(tail, head, k);
    // across the way it moves on screen
    const flat = (p: V3n) => p.xy.div(max(p.z.negate(), 0.1));
    const d = flat(head).sub(flat(tail));
    const dir = d.div(max(d.length(), 1e-5));
    const thick = max(float(o.size).mul(aM.w.mul(aM.w).mul(1.6).add(0.5)), mid.z.negate().mul(o.least));
    const pos = mid.add(vec3(dir.y.negate(), dir.x, 0).mul(q.y.mul(thick))).add(vec3(dir, 0).mul(q.x.mul(thick)));
    const show = alive.and(mid.z.lessThan(-0.3));
    this.mat.vertexNode = select(show, cameraProjectionMatrix.mul(vec4(pos, 1)), GONE);
    const C = COMMS.colors;
    const hue = mix(c3(C.signal), c3(C.warm), smoothstep(0.72, 0.9, aN.y));
    const p = uv();
    const across = p.y.sub(0.5).mul(2).pow(2).oneMinus().max(0).pow(1.5);
    const body = p.x.pow(1.6);
    const life = smoothstep(0, 0.05, u).mul(smoothstep(1, 0.9, u));
    const hot = smoothstep(0.8, 1, p.x).mul(across).mul(1.5);
    const shine = varying(aM.w.mul(0.9).add(0.35).mul(life));
    this.mat.colorNode = mix(hue, vec3(1), hot.mul(0.5)).mul(across.mul(body).add(hot)).mul(shine).mul(o.bright).mul(this.level);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

const WORDS = { max: 32, cols: 4, rows: 8, cw: 256, ch: 72, size: 44 };

export class Words {
  readonly mesh: THREE.Mesh;
  readonly time = uniform(-1);
  /** seconds over which they leave, one after another */
  readonly emit = uniform(1);
  readonly count = uniform(0);
  private canvas = document.createElement("canvas");
  private tex: THREE.CanvasTexture;
  private aspect = new THREE.InstancedBufferAttribute(new Float32Array(WORDS.max), 1);
  private geo: THREE.InstancedBufferGeometry;
  private mat = glowing();

  constructor(paths: Paths, flight: number, ease: number) {
    const W = WORDS;
    this.canvas.width = W.cols * W.cw;
    this.canvas.height = W.rows * W.ch;
    this.canvas.getContext("2d")!.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.anisotropy = 4;
    const geo = quads(W.max);
    const id = new Float32Array(W.max * 4);
    for (let i = 0; i < W.max; i++) {
      // number, angle (spread by the golden angle so none sit on each other), how far out, chance
      id.set([i, i * 2.399, 0.35 + 0.5 * (((i * 7) % 5) / 4), Math.random()], i * 4);
      this.aspect.array[i] = 1;
    }
    geo.setAttribute("aW", new THREE.InstancedBufferAttribute(id, 4));
    geo.setAttribute("aAspect", this.aspect);
    this.geo = geo;
    const aW = attribute("aW", "vec4");
    const asp = attribute("aAspect", "float");
    const u = this.time.sub(aW.x.div(max(this.count, 1)).mul(this.emit)).div(flight);
    const s = u.clamp(0, 1).pow(ease);
    const at = modelViewMatrix.mul(vec4(paths.round(s, float(0), aW.y.add(s.mul(2.4)), aW.z).pos, 1)).xyz;
    const dist = at.z.negate();
    // as tall as a person, and a little more with distance so they stay readable a while longer
    const h = max(float(1.15), dist.mul(0.021));
    const q = positionGeometry.xy;
    const pos = at.add(vec3(q.x.mul(h).mul(asp), q.y.mul(h), 0));
    const show = aW.x.lessThan(this.count).and(u.greaterThan(0)).and(u.lessThan(1)).and(dist.greaterThan(1));
    this.mat.vertexNode = select(show, cameraProjectionMatrix.mul(vec4(pos, 1)), GONE);
    const cell = vec2(aW.x.mod(W.cols), aW.x.div(W.cols).floor());
    // each word sits in the middle of its cell, as wide as its letters
    const wide = asp.mul(W.ch / W.cw);
    const p = uv();
    const at2 = varying(vec2(cell.x.add(0.5).add(p.x.sub(0.5).mul(wide)).div(W.cols), float(1).sub(cell.y.add(p.y.oneMinus()).div(W.rows))));
    const ink = texture(this.tex, at2);
    const fade = varying(smoothstep(0, 0.12, u).mul(smoothstep(0.34, 0.12, s)));
    const warm = varying(smoothstep(0.55, 0.95, aW.w));
    const C = COMMS.colors;
    this.mat.colorNode = mix(mix(c3(C.text), c3(C.warm), warm), vec3(1), 0.35).mul(ink.r.mul(1.9).add(ink.g.mul(0.5))).mul(fade);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }

  /** the words to fly (a long message sends its first ones) */
  set(text: string) {
    const W = WORDS;
    const words = text.trim().split(/\s+/).filter(Boolean).slice(0, W.max);
    const ctx = this.canvas.getContext("2d")!;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const face = fontOf("--font-screen", "system-ui, sans-serif");
    words.forEach((w, i) => {
      const x = ((i % W.cols) + 0.5) * W.cw;
      const y = (Math.floor(i / W.cols) + 0.5) * W.ch;
      let size = W.size;
      ctx.font = `700 ${size}px ${face}`;
      const room = W.cw - 28;
      const m = ctx.measureText(w).width;
      if (m > room) {
        size *= room / m;
        ctx.font = `700 ${size}px ${face}`;
      }
      // red: the letters; green: the glow round them
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - W.cw / 2, y - W.ch / 2, W.cw, W.ch);
      ctx.clip();
      ctx.globalCompositeOperation = "lighter";
      ctx.shadowColor = "#0f0";
      ctx.shadowBlur = 12;
      ctx.fillStyle = "#f00";
      ctx.fillText(w, x, y);
      ctx.restore();
      (this.aspect.array as Float32Array)[i] = Math.min(W.cw, Math.min(m, room) + 28) / W.ch;
    });
    this.aspect.needsUpdate = true;
    this.tex.needsUpdate = true;
    this.count.value = words.length;
    return words.length;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
    this.tex.dispose();
  }
}

export class Shaft {
  readonly mesh: THREE.Mesh;
  /** how far its head and its tail have come (0..1 of the path); its strength */
  readonly head = uniform(0);
  readonly tail = uniform(0);
  readonly level = uniform(0);
  private geo = new THREE.PlaneGeometry(1, 1, 40, 72);
  private mat = glowing();

  constructor(paths: Paths, clock: F) {
    this.mat.side = THREE.DoubleSide;
    const p = uv();
    const s = p.y.pow(2.2); // finer near the dish
    const r = paths.round(s, float(0), p.x.mul(Math.PI * 2), float(1.04));
    this.mat.positionNode = r.pos;
    const out = varying(modelViewMatrix.mul(vec4(r.out, 0)).xyz);
    const along = varying(s);
    const N = texture(noiseTexture());
    this.mat.colorNode = Fn(() => {
      const facing = normalize(out).dot(normalize(positionView)).abs();
      // threads running along it, faster than it turns
      const a = p.x.mul(3).add(along.mul(1.4));
      const n1 = N.sample(vec2(a, along.pow(0.5).mul(2.2).sub(clock.mul(0.9)))).r;
      const n2 = N.sample(vec2(a.mul(4).add(0.3), along.pow(0.5).mul(3.1).sub(clock.mul(1.7)))).g;
      const threads = smoothstep(0.42, 0.85, n1.mul(0.55).add(n2.mul(0.5)));
      const run = smoothstep(this.tail, this.tail.add(0.05), along).mul(smoothstep(this.head, this.head.sub(0.04), along));
      const near = exp(along.mul(-9)).mul(0.9).add(0.35);
      const C = COMMS.colors;
      const hue = mix(c3(C.signal), c3(C.warm), smoothstep(0.55, 0.8, n2).mul(0.5));
      return hue.mul(facing.pow(1.7)).mul(threads.mul(0.85).add(0.1)).mul(run).mul(near).mul(this.level);
    })();
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
