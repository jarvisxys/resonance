import * as THREE from "three/webgpu";
import { attribute, cameraProjectionMatrix, exp, float, max, mix, modelViewMatrix, positionGeometry, select, smoothstep, uniform, uv, vec2, vec3, vec4 } from "three/tsl";

// Sparks: spawned on the CPU wherever something happens (a strike on the crystal, an arc on the
// stone, the cables' plugs, the portal bursting), then flown by the GPU from where and when they
// were born: real ballistics with air drag (exact: v = g/k + (v0 - g/k) e^-kt), skittering along
// the floor when they land. Each is a streak stretched along its motion on screen, white-hot to
// orange to a dull red as it cools (hot metal), or cyan-white (electric).

const N = 3000;
const G = -9.8;

export type SparkKind = "hot" | "electric";

export class Sparks {
  readonly mesh: THREE.Mesh;
  /** the clock the sparks fly by (seconds; Sparks.update sets it) */
  readonly time = uniform(0);
  private geo: THREE.InstancedBufferGeometry;
  private o = new Float32Array(N * 4);
  private v = new Float32Array(N * 4);
  private t = new Float32Array(N * 4);
  private next = 0;
  private dirtyFrom = N;
  private dirtyTo = 0;
  private mat: THREE.MeshBasicNodeMaterial;

  constructor() {
    const quad = new THREE.PlaneGeometry(2, 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute("position", quad.getAttribute("position"));
    geo.setAttribute("uv", quad.getAttribute("uv"));
    // never born: born far in the future, so nothing shows until spawned
    for (let i = 0; i < N; i++) this.t[i * 4] = 1e9;
    geo.setAttribute("aO", new THREE.InstancedBufferAttribute(this.o, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aV", new THREE.InstancedBufferAttribute(this.v, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aT", new THREE.InstancedBufferAttribute(this.t, 4).setUsage(THREE.DynamicDrawUsage));
    geo.instanceCount = N;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.geo = geo;

    const aO = attribute("aO", "vec4"); // origin, floor height
    const aV = attribute("aV", "vec4"); // velocity, size
    const aT = attribute("aT", "vec4"); // birth, life, kind (0 hot, 1 electric), drag
    const age = max(this.time.sub(aT.x), 0);
    const a = age.div(aT.y);
    const alive = a.lessThan(1).and(this.time.greaterThanEqual(aT.x));
    const k = aT.w;
    const gv = vec3(0, G, 0);
    const term = gv.div(k);
    const e = exp(k.negate().mul(age));
    const fall = term.add(aV.xyz.sub(term).mul(e));
    const p0 = aO.xyz.add(term.mul(age)).add(aV.xyz.sub(term).mul(float(1).sub(e)).div(k));
    // landed: skitter along the floor, bouncing a little
    const under = aO.w.sub(p0.y);
    const landed = smoothstep(0, 0.001, under);
    const p = vec3(p0.x, mix(p0.y, aO.w.add(under.mul(0.12)), landed), p0.z);
    // drawn along the way it moves: once landed that is along the floor (and the little bounce),
    // not on down through it, so it lies flat instead of standing on the floor like a stick
    const vel = vec3(fall.x, mix(fall.y, fall.y.mul(-0.12), landed), fall.z);
    const pv = modelViewMatrix.mul(vec4(p, 1)).xyz;
    const vv = modelViewMatrix.mul(vec4(vel, 0)).xyz;
    const sp = vv.xy.length();
    const dir = vv.xy.div(max(sp, 0.001));
    const size = aV.w.mul(float(1).sub(a.mul(0.6)));
    const len = sp.mul(0.03).add(size).min(size.mul(28));
    const corner = positionGeometry.xy;
    const off = dir.mul(corner.x.mul(len)).add(vec2(dir.y.negate(), dir.x).mul(corner.y.mul(size)));
    const vpos = vec3(pv.xy.add(off), pv.z);
    // dead ones fold to a point behind the camera
    const clip = cameraProjectionMatrix.mul(vec4(vpos, 1));
    this.mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.mat.vertexNode = select(alive, clip, vec4(0, 0, -2, 1));
    // colour: cooling metal, or electric
    const temp = float(1).sub(a);
    const hot = mix(mix(vec3(1.4, 0.18, 0.03), vec3(3.2, 1.1, 0.25), smoothstep(0.15, 0.55, temp)), vec3(6.5, 5.2, 3.6), smoothstep(0.6, 0.95, temp));
    const elec = mix(vec3(0.4, 1.2, 3.0), vec3(4.5, 6, 7), smoothstep(0.4, 1, temp));
    const c = mix(hot, elec, aT.z);
    const q = uv().sub(0.5).mul(2);
    const across = float(1).sub(q.y.mul(q.y));
    const along = q.x.mul(0.5).add(0.5).mul(0.75).add(0.25);
    const fade = float(1).sub(a).pow(1.3);
    this.mat.colorNode = c.mul(across.mul(along).mul(fade));
    this.mat.opacityNode = float(1);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  /** one spark (positions and velocities in the group's frame) */
  spawn(o: THREE.Vector3, v: THREE.Vector3, opts: { floor?: number; size?: number; life?: number; kind?: SparkKind; drag?: number } = {}) {
    const i = this.next;
    this.next = (this.next + 1) % N;
    this.o.set([o.x, o.y, o.z, opts.floor ?? -1000], i * 4);
    this.v.set([v.x, v.y, v.z, opts.size ?? 0.035], i * 4);
    this.t.set([this.time.value, opts.life ?? 1.2, opts.kind === "electric" ? 1 : 0, opts.drag ?? 0.6], i * 4);
    this.dirtyFrom = Math.min(this.dirtyFrom, i);
    this.dirtyTo = Math.max(this.dirtyTo, i + 1);
    if (this.next === 0) {
      // wrapped: everything from here on is dirty too
      this.dirtyFrom = 0;
      this.dirtyTo = N;
    }
  }

  private _v = new THREE.Vector3();
  /** a spray: n sparks from o, around direction dir (unit) within `cone` radians, speed range */
  burst(n: number, o: THREE.Vector3, dir: THREE.Vector3, cone: number, speed: [number, number], opts: Parameters<Sparks["spawn"]>[2] = {}) {
    for (let i = 0; i < n; i++) {
      const v = this._v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(Math.tan(cone) * Math.random());
      v.add(dir).normalize().multiplyScalar(speed[0] + Math.random() * (speed[1] - speed[0]));
      this.spawn(o, v, { ...opts, life: (opts.life ?? 1.2) * (0.5 + Math.random() * 0.8), size: (opts.size ?? 0.035) * (0.6 + Math.random() * 0.8) });
    }
  }

  update(now: number) {
    this.time.value = now;
    if (this.dirtyTo <= this.dirtyFrom) return;
    for (const name of ["aO", "aV", "aT"]) {
      const a = this.geo.getAttribute(name) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(this.dirtyFrom * 4, (this.dirtyTo - this.dirtyFrom) * 4);
      a.needsUpdate = true;
    }
    this.dirtyFrom = N;
    this.dirtyTo = 0;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
