import * as THREE from "three/webgpu";
import {
  abs,
  attribute,
  buffer,
  clamp,
  exp,
  float,
  floor,
  fract,
  int,
  length,
  mix,
  sin,
  smoothstep,
  step,
  time,
  uniform,
  uv,
  vec3,
  vec4,
} from "three/tsl";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { beat } from "../audio/beat";
import { rng } from "../ring/rng";

// A person made of light (idea #16, ref: the "LIKE" hologram video): thousands of
// points scattered over a skinned, animated body, joined by hairline threads to their
// neighbours, with longer threads that stretch across the body as it moves. The points
// follow the body exactly (skinned on the GPU with the model's own bones), so any
// Mixamo clip plays through it. Brightness falls into horizontal rows like a depth
// camera's scan, and everything pulses with the beat (audio/beat.ts).
// One engine, two looks: the white depth-scan figure and the coloured dancer
// (hero/heroFigures.ts holds their settings).

export type CloudStyle = {
  /** standing height in metres */
  height: number;
  /** how many points on the body */
  points: number;
  /** point size in metres */
  pointSize: number;
  color: THREE.ColorRepresentation;
  /** if set, colour runs from `color` at the feet to `color2` at the head */
  color2?: THREE.ColorRepresentation;
  /** overall brightness (bloom picks up anything over ~0.85) */
  intensity: number;
  /** depth-scan rows: spacing (m), how dark the gaps get (0 = no rows, 1 = black)
   *  and how much of each row is lit (0..1 of the pitch). snap 0..1 pulls every point onto
   *  its row, like a scanner's lines (moves a point at most half a pitch). */
  rows: { pitch: number; depth: number; width?: number; snap?: number };
  /**
   * The threads. local: short threads to a nearby point (count, max length as a share of
   * height). long: threads across the body (count, length range). limb: threads from the
   * hands and forearms to the rest of the body, which stretch on every gesture.
   * alpha: their brightness relative to the points.
   */
  plexus: { local: number; localR: number; long: number; longR: [number, number]; limb: number; alpha: number };
  /** reaction to the beat: point glow, point size, thread flash */
  beat: { glow: number; size: number; threads: number };
  /** per-point shimmer, 0..1 */
  twinkle: number;
  /** clips to play in order (looped), each for `loops` plays, crossfading over `fade` s */
  clips: { name: string; loops: number; speed?: number }[];
  fade: number;
  /** point density per body part: bone-name pattern -> multiplier (hair soaks up points) */
  density?: { match: RegExp; scale: number }[];
  /** accent colours per body part: points (and threads) whose main bone matches take this colour */
  accents?: { match: RegExp; color: THREE.ColorRepresentation }[];
  /** the build: grows outward from this bone over `seconds` */
  reveal: { from: string; seconds: number };
  reducedMotion: boolean;
};

type Sample = {
  pos: Float32Array;
  idx: Float32Array;
  w: Float32Array;
  seed: Float32Array;
  /** the dominant bone per point */
  bone: Uint16Array;
  count: number;
};

/** Scatter points evenly (by area) over the bind-pose surface, blending each one's skin weights. */
function scatter(geo: THREE.BufferGeometry, count: number, seed: number, areaScale: (bone: number) => number): Sample {
  const P = geo.getAttribute("position");
  const SI = geo.getAttribute("skinIndex");
  const SW = geo.getAttribute("skinWeight");
  const index = geo.index;
  const tris = index ? index.count / 3 : P.count / 3;
  const vi = (t: number, k: number) => (index ? index.getX(t * 3 + k) : t * 3 + k);

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const cum = new Float64Array(tris);
  let total = 0;
  for (let t = 0; t < tris; t++) {
    a.fromBufferAttribute(P, vi(t, 0));
    b.fromBufferAttribute(P, vi(t, 1));
    c.fromBufferAttribute(P, vi(t, 2));
    // dominant bone of the first corner decides the density (thin out hair, say)
    const i0 = vi(t, 0);
    let best = 0;
    for (let j = 1; j < 4; j++) if (SW.getComponent(i0, j) > SW.getComponent(i0, best)) best = j;
    total += (b.sub(a).cross(c.sub(a)).length() / 2) * areaScale(SI.getComponent(i0, best));
    cum[t] = total;
  }

  const r = rng(seed);
  const out: Sample = {
    pos: new Float32Array(count * 3),
    idx: new Float32Array(count * 4),
    w: new Float32Array(count * 4),
    seed: new Float32Array(count),
    bone: new Uint16Array(count),
    count,
  };
  const acc = new Map<number, number>();
  for (let n = 0; n < count; n++) {
    // pick a triangle by area (binary search), then a uniform point inside it
    const x = r.next() * total;
    let lo = 0;
    let hi = tris - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    let u = r.next();
    let v = r.next();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const bary = [1 - u - v, u, v];
    let px = 0;
    let py = 0;
    let pz = 0;
    acc.clear();
    for (let k = 0; k < 3; k++) {
      const i = vi(lo, k);
      px += P.getX(i) * bary[k];
      py += P.getY(i) * bary[k];
      pz += P.getZ(i) * bary[k];
      for (let j = 0; j < 4; j++) {
        const wt = SW.getComponent(i, j) * bary[k];
        if (wt <= 0) continue;
        const bi = SI.getComponent(i, j);
        acc.set(bi, (acc.get(bi) ?? 0) + wt);
      }
    }
    out.pos.set([px, py, pz], n * 3);
    const top = [...acc.entries()].sort((p, q) => q[1] - p[1]).slice(0, 4);
    const sum = top.reduce((s, e) => s + e[1], 0) || 1;
    top.forEach(([bi, wt], j) => {
      out.idx[n * 4 + j] = bi;
      out.w[n * 4 + j] = wt / sum;
    });
    out.bone[n] = top[0]?.[0] ?? 0;
    out.seed[n] = r.next();
  }
  return out;
}

/** With reduced motion the figure holds this point of its first clip (0..1). */
const STILL_AT = 0.45;

/** Pairs of point indices for the threads, chosen in the bind pose. */
function threads(s: Sample, style: CloudStyle, bodyH: number, limbBones: Set<number>, boneNames: string[], seed: number) {
  const r = rng(seed);
  // no thread from one leg to the other: across that gap they read as a web skirt
  const legSide = boneNames.map((n) => (/(UpLeg|Leg|Foot|Toe)/.test(n) ? (/Left/.test(n) ? 1 : /Right/.test(n) ? 2 : 0) : 0));
  const apart = (i: number, j: number) => {
    const a = legSide[s.bone[i]];
    const b = legSide[s.bone[j]];
    return a !== 0 && b !== 0 && a !== b;
  };
  const pairs: number[] = [];
  const P = s.pos;
  const d2 = (i: number, j: number) => {
    const dx = P[i * 3] - P[j * 3];
    const dy = P[i * 3 + 1] - P[j * 3 + 1];
    const dz = P[i * 3 + 2] - P[j * 3 + 2];
    return dx * dx + dy * dy + dz * dz;
  };

  // short threads: a spatial hash finds a neighbour within localR
  const R = style.plexus.localR * bodyH;
  const cell = R;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < s.count; i++) {
    const k = key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }
  for (let n = 0; n < style.plexus.local; n++) {
    const i = r.int(0, s.count - 1);
    const list = grid.get(key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]));
    if (!list || list.length < 2) continue;
    for (let tries = 0; tries < 6; tries++) {
      const j = list[r.int(0, list.length - 1)];
      if (j !== i && d2(i, j) < R * R && d2(i, j) > (R * 0.15) ** 2) {
        pairs.push(i, j);
        break;
      }
    }
  }

  // long threads across the body, and limb threads that stretch with every gesture
  const span = (lo: number, hi: number, from: (() => number) | null, n: number) => {
    const a2 = (lo * bodyH) ** 2;
    const b2 = (hi * bodyH) ** 2;
    for (let k = 0; k < n; k++) {
      const i = from ? from() : r.int(0, s.count - 1);
      for (let tries = 0; tries < 24; tries++) {
        const j = r.int(0, s.count - 1);
        const d = d2(i, j);
        if (d > a2 && d < b2 && !apart(i, j)) {
          pairs.push(i, j);
          break;
        }
      }
    }
  };
  span(style.plexus.longR[0], style.plexus.longR[1], null, style.plexus.long);
  const limbPts: number[] = [];
  for (let i = 0; i < s.count; i++) if (limbBones.has(s.bone[i])) limbPts.push(i);
  if (limbPts.length) span(0.15, 0.5, () => limbPts[r.int(0, limbPts.length - 1)], style.plexus.limb);
  return pairs;
}

export class PointCloudHologram {
  /** place this; the figure stands on its origin facing +z */
  readonly group = new THREE.Group();
  /** 0..1 overall level (fade the whole thing in or out) */
  readonly level = uniform(1);

  private readonly root: THREE.Object3D;
  private readonly skinned: THREE.SkinnedMesh;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions: THREE.AnimationAction[] = [];
  private readonly loops: number[] = [];
  private current = -1;
  private playing = 0;
  private readonly revealR = uniform(0);
  private readonly kick = uniform(0);
  /** skinned-mesh space to the figure's own space (its y is up on the stage, wherever it stands on the ring) */
  private readonly toFigure = uniform(new THREE.Matrix4());
  private readonly fromFigure = uniform(new THREE.Matrix4());
  private readonly maxReveal: number;
  private revealT = -1;
  private readonly points: THREE.Mesh;
  private readonly lines: THREE.LineSegments;

  constructor(gltf: GLTF, private style: CloudStyle) {
    this.root = cloneSkinned(gltf.scene);
    let found: THREE.SkinnedMesh | null = null;
    this.root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh && !found) found = o as THREE.SkinnedMesh;
    });
    if (!found) throw new Error("PointCloudHologram: no skinned mesh in the model");
    const skinned: THREE.SkinnedMesh = found;
    this.skinned = skinned;
    // the body itself is never drawn; it only carries the skeleton the points follow
    skinned.material = new THREE.MeshBasicNodeMaterial({ visible: false });
    skinned.frustumCulled = false;

    // stand it on the origin at the requested height
    this.root.updateMatrixWorld(true);
    const geo = skinned.geometry;
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const bodyH = bb.max.y - bb.min.y;
    const box = new THREE.Box3().setFromObject(this.root);
    const k = style.height / (box.max.y - box.min.y);
    this.root.scale.setScalar(k);
    this.root.position.y = -box.min.y * k;
    this.group.add(this.root);
    // metres per unit inside the skinned mesh (the model's own nodes may scale it too)
    this.group.updateMatrixWorld(true);
    const unit = skinned.matrixWorld.getMaxScaleOnAxis();

    // ---- motion: the clips, held in place (no travelling off the stage) ----
    this.mixer = new THREE.AnimationMixer(this.root);
    // which axis of the hips track is "up" (an imported Z-up rig keeps height in z)
    const hips = skinned.skeleton.bones.find((b) => b.name.endsWith("Hips"));
    const upAxis = hips?.parent ? localUpAxis(hips.parent) : 1;
    for (const c of style.clips) {
      const clip = gltf.animations.find((a) => a.name === c.name);
      if (!clip) continue;
      const held = clip.clone();
      for (const tr of held.tracks) if (tr.name.endsWith("Hips.position")) holdInPlace(tr, upAxis);
      const act = this.mixer.clipAction(held);
      act.setLoop(THREE.LoopRepeat, Infinity);
      act.timeScale = c.speed ?? 1;
      this.actions.push(act);
      this.loops.push(c.loops);
    }
    this.next();

    // ---- the points ----
    const bones = skinned.skeleton.bones;
    const areaScale = (bone: number) => {
      const name = bones[bone]?.name ?? "";
      for (const d of style.density ?? []) if (d.match.test(name)) return d.scale;
      return 1;
    };
    const S = scatter(geo, style.points, 1797, areaScale);
    // accent colour per point (rgb, and 1 where it applies), from its main bone
    const accentOf = bones.map((b) => {
      const a = style.accents?.find((x) => x.match.test(b.name));
      return a ? new THREE.Color(a.color) : null;
    });
    const tint = new Float32Array(S.count * 4);
    for (let i = 0; i < S.count; i++) {
      const c = accentOf[S.bone[i]];
      if (c) tint.set([c.r, c.g, c.b, 1], i * 4);
    }
    const boneId = (part: string) => bones.findIndex((b) => b.name.endsWith(part));
    const limb = new Set(
      bones.map((b, i) => (/(Hand|ForeArm)/.test(b.name) ? i : -1)).filter((i) => i >= 0),
    );

    // the build grows from this bone's points (bind pose), out to the farthest point
    const fromBone = boneId(style.reveal.from);
    const centre = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < S.count; i++) {
      if (S.bone[i] !== fromBone) continue;
      centre.x += S.pos[i * 3];
      centre.y += S.pos[i * 3 + 1];
      centre.z += S.pos[i * 3 + 2];
      n++;
    }
    centre.divideScalar(Math.max(1, n));
    let far = 0;
    for (let i = 0; i < S.count; i++) {
      far = Math.max(far, Math.hypot(S.pos[i * 3] - centre.x, S.pos[i * 3 + 1] - centre.y, S.pos[i * 3 + 2] - centre.z));
    }
    this.maxReveal = far * 1.05;

    // skinning on the GPU with the model's own bone matrices
    // (the TSL typings don't follow mat4 buffer elements through, hence the loose type)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const boneMats = buffer(skinned.skeleton.boneMatrices, "mat4", bones.length) as any;
    const bindM = uniform(skinned.bindMatrix);
    const bindI = uniform(skinned.bindMatrixInverse);
    const skin = (p: THREE.Node, idx: THREE.Node, w: THREE.Node): THREE.Node<"vec3"> => {
      const pv = p as unknown as ReturnType<typeof vec3>;
      const iv = idx as unknown as ReturnType<typeof vec4>;
      const wv = w as unknown as ReturnType<typeof vec4>;
      const b = bindM.mul(vec4(pv, 1));
      const s = boneMats
        .element(int(iv.x))
        .mul(b)
        .mul(wv.x)
        .add(boneMats.element(int(iv.y)).mul(b).mul(wv.y))
        .add(boneMats.element(int(iv.z)).mul(b).mul(wv.z))
        .add(boneMats.element(int(iv.w)).mul(b).mul(wv.w));
      return bindI.mul(s as ReturnType<typeof vec4>).xyz;
    };

    const still = style.reducedMotion;
    const t = still ? float(0) : time;
    const c1 = new THREE.Color(style.color);
    const c2 = new THREE.Color(style.color2 ?? style.color);
    const lo = bb.min.y;
    const revealC = vec3(centre.x, centre.y, centre.z);

    {
      const g = new THREE.InstancedBufferGeometry();
      const quad = new THREE.PlaneGeometry(1, 1);
      g.index = quad.index;
      g.setAttribute("position", quad.getAttribute("position"));
      g.setAttribute("uv", quad.getAttribute("uv"));
      g.setAttribute("cpos", new THREE.InstancedBufferAttribute(S.pos, 3));
      g.setAttribute("cidx", new THREE.InstancedBufferAttribute(S.idx, 4));
      g.setAttribute("cw", new THREE.InstancedBufferAttribute(S.w, 4));
      g.setAttribute("cseed", new THREE.InstancedBufferAttribute(S.seed, 1));
      g.setAttribute("ctint", new THREE.InstancedBufferAttribute(tint, 4));
      g.instanceCount = S.count;

      const m = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const bind = attribute("cpos", "vec3");
      const seed = attribute("cseed", "float");
      const skinnedPos = skin(bind, attribute("cidx", "vec4"), attribute("cw", "vec4"));
      // onto the scan rows (in the figure's frame, so the rows stay level on the stage)
      const fp = this.toFigure.mul(vec4(skinnedPos, 1));
      const rowY = floor(fp.y.div(style.rows.pitch).add(0.5)).mul(style.rows.pitch);
      const snapped = this.fromFigure.mul(vec4(fp.x, mix(fp.y, rowY, style.rows.snap ?? 0), fp.z, 1)).xyz;
      const local = snapped;
      m.positionNode = local;

      // the build: points light up as the reveal front passes them, with a bright edge
      const dist = length(bind.sub(revealC));
      const shown = step(dist, this.revealR);
      const front = exp(this.revealR.sub(dist).mul(-40 / bodyH)).mul(shown).mul(2.5);

      // depth-scan rows, level on the stage while the body moves through them
      const fy = this.toFigure.mul(vec4(local, 1)).y;
      const row = abs(fract(fy.div(style.rows.pitch)).sub(0.5)).mul(2);
      const lit = style.rows.width ?? 0.65;
      const rows = mix(float(1), smoothstep(lit, lit * 0.5, row), style.rows.depth);
      const shimmer = sin(t.mul(seed.mul(5).add(2)).add(seed.mul(60))).mul(0.5 * style.twinkle).add(1 - 0.5 * style.twinkle);
      const pulse = float(1).add(this.kick.mul(style.beat.glow));

      const along = clamp(bind.y.sub(lo).div(bodyH), 0, 1);
      const ctint = attribute("ctint", "vec4");
      const col = mix(mix(vec3(c1.r, c1.g, c1.b), vec3(c2.r, c2.g, c2.b), along), ctint.xyz, ctint.w);
      const dot = clamp(float(1).sub(length(uv().sub(0.5)).mul(2)), 0, 1);
      m.colorNode = col.mul(style.intensity);
      m.opacityNode = dot
        .mul(dot)
        .mul(rows)
        .mul(shimmer)
        .mul(pulse)
        .mul(shown.add(front))
        .mul(this.level);
      m.scaleNode = float(style.pointSize / unit).mul(float(1).add(this.kick.mul(style.beat.size)));

      this.points = new THREE.Mesh(g, m);
      this.points.frustumCulled = false;
      this.points.renderOrder = 5;
      skinned.add(this.points);
    }

    {
      const pairs = threads(S, style, bodyH, limb, bones.map((b) => b.name), 2029);
      const nV = pairs.length;
      const pos = new Float32Array(nV * 3);
      const idx = new Float32Array(nV * 4);
      const w = new Float32Array(nV * 4);
      const sd = new Float32Array(nV);
      const lt = new Float32Array(nV * 4);
      pairs.forEach((p, v) => {
        lt.set(tint.subarray(p * 4, p * 4 + 4), v * 4);
        pos.set(S.pos.subarray(p * 3, p * 3 + 3), v * 3);
        idx.set(S.idx.subarray(p * 4, p * 4 + 4), v * 4);
        w.set(S.w.subarray(p * 4, p * 4 + 4), v * 4);
        sd[v] = S.seed[pairs[v - (v % 2)]];
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("lidx", new THREE.BufferAttribute(idx, 4));
      g.setAttribute("lw", new THREE.BufferAttribute(w, 4));
      g.setAttribute("lseed", new THREE.BufferAttribute(sd, 1));
      g.setAttribute("ltint", new THREE.BufferAttribute(lt, 4));

      const m = new THREE.LineBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const bind = attribute("position", "vec3");
      const seed = attribute("lseed", "float");
      m.positionNode = skin(bind, attribute("lidx", "vec4"), attribute("lw", "vec4"));
      const shown = step(length(bind.sub(revealC)), this.revealR);
      // a few threads flash on each kick
      const flash = step(0.82, seed).mul(this.kick).mul(style.beat.threads);
      const along = clamp(bind.y.sub(lo).div(bodyH), 0, 1);
      const ltint = attribute("ltint", "vec4");
      const col = mix(mix(vec3(c1.r, c1.g, c1.b), vec3(c2.r, c2.g, c2.b), along), ltint.xyz, ltint.w);
      m.colorNode = col.mul(style.intensity);
      m.opacityNode = float(style.plexus.alpha).mul(seed.mul(0.6).add(0.4)).add(flash).mul(shown).mul(this.level);
      this.lines = new THREE.LineSegments(g, m);
      this.lines.frustumCulled = false;
      this.lines.renderOrder = 5;
      skinned.add(this.lines);
    }
  }

  /** 0..1: how far the build has got (for things that appear with it) */
  get shown() {
    return this.revealT < 0 ? 0 : Math.min(1, this.revealT / this.style.reveal.seconds);
  }

  /** Start building (from the reveal bone outward). */
  /** Start the build; `clipAt` (s) starts the opening clip that far in (the cinematic entry
   *  starts the Watcher's sign partway, so he points at the sky as the comet comes). */
  build(clipAt = 0) {
    if (this.revealT >= 0) return;
    this.revealT = 0;
    // the first clip starts with the build, so the motion she appears in is always the opening one
    this.restart();
    const act = this.actions[this.current];
    if (act && clipAt > 0) {
      act.time = clipAt;
      this.playing = clipAt;
    }
  }

  private restart() {
    this.mixer.stopAllAction();
    this.current = -1;
    this.next();
  }

  /** Show fully built at once. */
  built() {
    this.revealT = this.style.reveal.seconds;
  }

  private next() {
    if (!this.actions.length) return;
    const prev = this.actions[this.current];
    this.current = (this.current + 1) % this.actions.length;
    const act = this.actions[this.current];
    act.reset().play();
    if (prev && prev !== act) prev.crossFadeTo(act, this.style.fade, false);
    this.playing = 0;
  }

  update(dt: number) {
    const still = this.style.reducedMotion;
    // the build
    if (this.revealT >= 0) this.revealT += dt;
    const r = this.revealT < 0 ? 0 : Math.min(1, this.revealT / this.style.reveal.seconds);
    const e = 1 - Math.pow(1 - r, 2.2);
    this.revealR.value = still ? (this.revealT >= 0 ? this.maxReveal : 0) : e * this.maxReveal;

    // the dance
    if (!still) {
      this.mixer.update(dt);
      const act = this.actions[this.current];
      if (act) {
        this.playing += dt * Math.abs(act.timeScale);
        const len = act.getClip().duration * this.loops[this.current];
        if (this.actions.length > 1 && this.playing >= len - this.style.fade) this.next();
      }
    } else if (this.playing === 0) {
      // reduced motion: one held moment of the first clip (time 0 can still be the bind T-pose)
      const act = this.actions[this.current];
      if (act) {
        act.reset().play();
        act.time = act.getClip().duration * STILL_AT;
      }
      this.mixer.update(0);
      this.playing = 1;
    }
    this.root.updateMatrixWorld(true);
    this.skinned.skeleton.update();
    this.group.updateWorldMatrix(true, false);
    this.toFigure.value.copy(this.group.matrixWorld).invert().multiply(this.skinned.matrixWorld);
    this.fromFigure.value.copy(this.toFigure.value).invert();

    this.kick.value = still ? 0 : beat.kick;
  }

  /** Frees the GPU side only (three re-uploads it if drawn again, so this is safe to call
   *  on a figure still in use, as React's dev double-cleanup does). The motion is left alone:
   *  stopping the mixer would snap the body back to its bind T-pose. */
  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.lines.geometry.dispose();
    (this.lines.material as THREE.Material).dispose();
  }
}

/**
 * Keep a hips track's quick sway but drop any travel, so the figure dances on its spot:
 * subtract a moving average (about `window` seconds wide) of the horizontal position.
 */
function holdInPlace(track: THREE.KeyframeTrack, up: number, window = 0.9) {
  const v = track.values;
  const times = track.times;
  const n = times.length;
  if (n < 2) return;
  const dt = (times[n - 1] - times[0]) / (n - 1);
  const half = Math.max(1, Math.round(window / 2 / Math.max(dt, 1e-3)));
  // the two ground axes; height is left alone, so sitting and kneeling still read
  for (const axis of [0, 1, 2].filter((a) => a !== up)) {
    const src = new Float32Array(n);
    for (let i = 0; i < n; i++) src[i] = v[i * 3 + axis];
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let c = 0;
      for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
        sum += src[j];
        c++;
      }
      v[i * 3 + axis] = src[i] - sum / c;
    }
  }
}

/** The axis (0 x, 1 y, 2 z) of `node`'s local space that points most nearly world-up. */
function localUpAxis(node: THREE.Object3D) {
  node.updateWorldMatrix(true, false);
  const q = new THREE.Quaternion();
  node.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3());
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q.invert());
  const a = [Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)];
  return a.indexOf(Math.max(...a));
}
