import * as THREE from "three/webgpu";
import {
  Fn, abs, atan, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cos, dot, exp, float, fwidth, hash, length,
  linearDepth, max, mix, mod, normalize, positionGeometry, pow, screenUV, select, sign, sin, smoothstep, texture, time, varying,
  vec2, vec3, vec4, viewportDepthTexture, viewportTexture,
} from "three/tsl";
import { shimmer } from "../audio/sfx";
import { noiseTexture } from "../portal/fx/noise";
import { CIRCUMFERENCE, RADIUS } from "./geometry";

// Something passes the window side's hex field (ideas #41, #42): the drone, the comet, a message on its
// way to Earth. The field is a sheet of hexagonal plates of hard light, clear as glass and not there to
// the eye until it is disturbed:
//
//   near   a thing coming up to it dents the sheet. The plates before it show by what glass does: they
//          bend the view behind them, their bevelled rims catch the thing's light, and a little current
//          creeps along the seams between them
//   way    the plates it goes through open from the middle out, and grow shut behind it
//   hit    the shock runs out through the sheet: each plate rocks as it arrives, so Earth shivers in
//          it and glints run outward; the seams spark and cool
//   stream a beam running through holds its way open, with the plates round it trembling; nothing is
//          drawn in the beam itself, so what flies there and Earth behind it stay clear
//
// Each kind of thing is one patch of the window's plane (z), drawn only while the field is awake there.
// Below the top of the shield its plates lie in the shield's own axes (RingShield.tsx: along the ring,
// and up); in the ring's open middle, where the comet goes, in the plane's.

/** the plane the field lies in, and how high above the floor its own lattice goes */
export const WINDOW_FIELD = { z: -60.7, top: 120, cell: 6 };
/** the shield's cell, a whole number of them round the ring */
export const CELL = CIRCUMFERENCE / Math.round(CIRCUMFERENCE / WINDOW_FIELD.cell);

export type PassLook = {
  /** a plate's size (m), and the radius of the way that opens for it (m) */
  cell: number;
  hole: number;
  /** how far round the thing plates wake (m), and from how far off it is felt (m) */
  halo: number;
  feel: number;
  /** the shock: how far it reaches (m), how fast it runs (m/s), its wavelength (m), how far plates rock (rad) */
  reach: number;
  speed: number;
  wave: number;
  rock: number;
  /** how bright the seams' current is, and the light on the glass */
  seam: number;
  glass: number;
  /** tremors a second while something streams through */
  beat: number;
  /** the colour where it is hottest, and as it cools */
  color: string;
  far: string;
};

export const PASS = {
  drone: { cell: CELL / 4, hole: 1.15, halo: 4.6, feel: 13, reach: 19, speed: 13, wave: 4.2, rock: 0.16, seam: 1.25, glass: 1, beat: 0, color: "#a9ecff", far: "#3c62ff" },
  message: { cell: CELL / 2, hole: 10.5, halo: 9, feel: 1, reach: 46, speed: 24, wave: 9, rock: 0.11, seam: 0.5, glass: 0.75, beat: 1.3, color: "#8fe9ff", far: "#3f63e8" },
  comet: { cell: 15, hole: 24, halo: 62, feel: 420, reach: 300, speed: 140, wave: 62, rock: 0.3, seam: 3.8, glass: 2.7, beat: 1.1, color: "#9fe2ff", far: "#8a4dff" },
} satisfies Record<string, PassLook>;
export type PassKind = keyof typeof PASS;

/** how long a way stays open after a hit, and takes to open and to grow shut (s) */
const WAY = { hold: 0.3, open: 0.12, shut: 1.1 };
/** a shock is over after it has run out and its plates are still (s) */
const FADE = 2.2;

type Hit = { x: number; y: number; age: number; power: number };
type Slot = {
  look: PassLook;
  /** the thing now: where, how near (0..1, and what it is heading for), how far off (m), how much streams through */
  x: number;
  y: number;
  near: number;
  want: number;
  off: number;
  stream: number;
  flow: number;
  /** its last two ways through the field */
  hits: [Hit, Hit];
  /** the way: where, how open */
  wx: number;
  wy: number;
  open: number;
  clock: (() => number) | null;
  last: number;
};
const still = (): Hit => ({ x: 0, y: -RADIUS, age: 99, power: 0 });
const KINDS = Object.keys(PASS) as PassKind[];
const slots = Object.fromEntries(
  KINDS.map((k) => [k, { look: PASS[k], x: 0, y: -RADIUS, near: 0, want: 0, off: 0, stream: 0, flow: 0, hits: [still(), still()], wx: 0, wy: -RADIUS, open: 0, clock: null, last: 0 }]),
) as unknown as Record<PassKind, Slot>;

const lasts = (L: PassLook) => L.reach / L.speed + FADE;
const ringing = (q: Slot) => q.hits.some((h) => h.power > 0 && h.age < lasts(q.look));
const busy = (q: Slot) => q.near > 0.004 || q.want > 0 || q.open > 0 || q.flow > 0.004 || ringing(q);
const timed = (q: Slot, clock: (() => number) | null) => {
  if (q.clock !== clock) q.last = clock?.() ?? 0;
  q.clock = clock;
};

/** something went through the field at world (x, y): `power` 1 is usual; `clock` its own time (s), for
 *  something flying in slow motion */
export function hitWindow(kind: PassKind, x: number, y: number, power = 1, clock: (() => number) | null = null) {
  const q = slots[kind];
  timed(q, clock);
  const h = q.hits[0].age > q.hits[1].age ? q.hits[0] : q.hits[1];
  Object.assign(h, { x, y, age: 0, power });
  shimmer({ x, y, z: WINDOW_FIELD.z }, Math.min(1.2, power * (kind === "drone" ? 0.55 : 0.9)), kind === "comet" ? 260 : 24);
}

/** something is at world (x, y), `off` metres from the field: call it every frame while it is about
 *  (the field settles by itself when the calls stop). `stream` 0..1: how much runs through it */
export function nearWindow(kind: PassKind, x: number, y: number, off: number, stream = 0, clock: (() => number) | null = null) {
  const q = slots[kind];
  const k = Math.max(0, 1 - Math.abs(off) / q.look.feel);
  if (k <= 0 && !busy(q)) return;
  timed(q, clock);
  Object.assign(q, { x, y, off, stream, want: k * k * (3 - 2 * k) });
}

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;
type V4 = THREE.Node<"vec4">;

/** distance to the edge of the hex cell a place is in (in cells), and from the cell's middle to it */
const hex = Fn(([q]: [V2]) => {
  const r = vec2(1, 1.7320508);
  const h = r.mul(0.5);
  const a = mod(q, r).sub(h);
  const b = mod(q.sub(h), r).sub(h);
  const g = select(dot(a, a).lessThan(dot(b, b)), a, b);
  const ag = abs(g);
  return vec3(float(0.5).sub(max(dot(ag, vec2(0.5, 0.8660254)), ag.x)), g);
});

/** what the GPU reads for a patch, four numbers at a time */
const FIELDS = ["aBox", "aNear", "aHitA", "aHitB", "aWay", "aWave", "aFeel", "aTint", "aFar"] as const;
const STRIDE = FIELDS.length * 4;

export class WindowField {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.InstancedBufferGeometry();
  private mat: THREE.MeshBasicNodeMaterial;
  private data = new THREE.InstancedInterleavedBuffer(new Float32Array(KINDS.length * STRIDE), STRIDE, 1);
  private frames = 0;
  private tints = KINDS.map((k) => [new THREE.Color(PASS[k].color), new THREE.Color(PASS[k].far)]);

  /** bends: whether the plates bend the view behind them (the picture drawn so far is read back) */
  constructor(private bends = true) {
    const quad = new THREE.PlaneGeometry(2, 2);
    this.geo.index = quad.index;
    this.geo.setAttribute("position", quad.getAttribute("position"));
    this.data.setUsage(THREE.DynamicDrawUsage);
    FIELDS.forEach((name, i) => this.geo.setAttribute(name, new THREE.InterleavedBufferAttribute(this.data, 4, i * 4)));
    this.geo.instanceCount = KINDS.length;
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.mat = this.material();
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  private material() {
    // premultiplied: the plates put back the bent view in place of what was drawn, and add their light
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const raw = Object.fromEntries(FIELDS.map((n) => [n, attribute(n, "vec4")])) as unknown as Record<(typeof FIELDS)[number], V4>;
    const v = Object.fromEntries(FIELDS.map((n) => [n, varying(raw[n])])) as unknown as Record<(typeof FIELDS)[number], V4>;
    const place = raw.aBox.xy.add(positionGeometry.xy.mul(raw.aBox.z));
    m.positionNode = vec3(place, WINDOW_FIELD.z);
    const P = varying(place) as unknown as V2;
    const N = texture(noiseTexture());
    const drawn = viewportTexture();

    const shade = Fn(() => {
      const own = v.aBox.w.lessThan(0); // the shield's own axes: along the ring, and up from its floor
      const cell = v.aBox.w.abs();
      const R = length(P).toVar();
      const T = select(own, vec2(P.y.negate(), P.x).div(R), vec2(1, 0)).toVar();
      const U = select(own, P.negate().div(R), vec2(0, 1)).toVar();
      const lattice = (p: V2) => select(own, vec2(mod(atan(p.x, p.y.negate()).mul(RADIUS), float(CIRCUMFERENCE)), float(RADIUS).sub(length(p))), p) as unknown as V2;
      const squeeze = select(own, R.div(RADIUS), float(1));
      const C = CIRCUMFERENCE;
      /** from a place o to q, in metres */
      const way = (q: V2, o: V2) => {
        const d = q.sub(lattice(o));
        return vec2(select(own, mod(d.x.add(C / 2), float(C)).sub(C / 2), d.x).mul(squeeze), d.y);
      };

      // ---- the plate this place is in
      const Q = lattice(P).toVar();
      const h = hex(Q.div(cell)).toVar();
      const e = h.x; // 0 at the seam .. 0.5 in the plate's middle
      const g = h.yz;
      const mid = Q.sub(g.mul(cell)).toVar();
      const id = mid.div(cell).mul(2).add(0.5).floor().add(vec2(700, 900));
      const r1 = hash(id.x.mul(3.0).add(id.y.mul(4099))).toVar();
      const r2 = hash(id.x.mul(7.0).add(id.y.mul(1787)).add(11)).toVar();
      // the seam nearest: which way it lies, where along it, and a number of its own
      const ag = abs(g);
      const sg = sign(g);
      const en = select(ag.x.greaterThan(dot(ag, vec2(0.5, 0.8660254))), vec2(sg.x, 0), vec2(sg.x.mul(0.5), sg.y.mul(0.8660254))).toVar();
      const along = dot(g, vec2(en.y.negate(), en.x));
      const em = mid.div(cell).add(en.mul(0.5)).mul(vec2(4, 2.3094011)).add(0.5).floor().add(vec2(600, 600));
      const r3 = hash(em.x.mul(5.0).add(em.y.mul(3571)).add(3)).toVar();
      const slow = N.sample(mid.mul(0.0061)).r; // uneven ground: the shock runs ahead here, lags there

      // ---- what disturbs it: the thing near it, its shocks, the stream
      const halo = v.aFeel.x;
      const dn = way(mid, v.aNear.xy).toVar();
      const ln = length(dn).toVar();
      const near = exp(ln.div(halo).mul(ln.div(halo)).negate()).mul(v.aNear.z).toVar();
      const speed = v.aWave.x;
      const reach = v.aWave.y;
      const swing = speed.div(v.aWave.z).mul(Math.PI * 2);
      const shock = (H: V4) => {
        const d = way(mid, H.xy);
        const l = length(d);
        const dc = l.mul(slow.mul(0.45).add(0.78));
        const a = H.z.sub(dc.div(speed)).sub(r1.mul(0.1)).max(0);
        const fall = exp(dc.div(reach).mul(-2.6)).mul(smoothstep(reach, reach.mul(0.6), dc)).mul(H.w).mul(smoothstep(0, 0.05, a));
        const ring = sin(a.mul(swing)).mul(exp(a.mul(-2.1))).mul(fall);
        const fire = exp(a.mul(r2.mul(1.9).add(1.9)).negate()).mul(fall);
        return vec3(d.div(l.max(0.01)).mul(ring), fire);
      };
      const hits = shock(v.aHitA).add(shock(v.aHitB)).toVar();
      const fire = hits.z;
      const dw = way(mid, v.aWay.xy).toVar();
      const lw = length(dw).toVar();
      const flow = exp(lw.sub(v.aWay.w).max(0).div(halo).negate()).mul(v.aFeel.y).toVar();
      const tremor = sin(time.mul(v.aTint.w).mul(Math.PI * 2).sub(lw.div(v.aWave.z).mul(Math.PI * 2)).add(r1.mul(1.4)));
      const wake = near.add(fire.mul(0.9)).add(flow.mul(0.8)).clamp(0, 1).toVar();

      // the way through: plates open from the middle, each in its own moment
      const within = smoothstep(v.aWay.w.add(cell.mul(0.55)), v.aWay.w.sub(cell.mul(0.2)), lw.add(r1.sub(0.5).mul(cell).mul(0.7)));
      const op = v.aWay.z.mul(1.6).sub(r2.mul(0.6)).clamp(0, 1).mul(within).toVar();
      // (its rim, from the plate's middle: uneven, as if burnt away)
      const burn = N.sample(Q.div(cell).mul(0.31).add(vec2(r1, r2))).b.sub(0.5).mul(op).mul(op.oneMinus()).mul(1.1);
      const edge = op.mul(0.6).sub(0.04).add(burn).toVar();
      const px = fwidth(e).toVar();
      const there = smoothstep(edge.sub(px.add(0.01)), edge.add(px.add(0.01)), float(0.5).sub(e)).toVar();
      const rim = exp(float(0.5).sub(e).sub(edge).abs().mul(-42)).mul(op).mul(op.oneMinus()).mul(4);

      // ---- how the plate lies: dented, rocking, never quite flat; bevelled along its rim
      const lean = hits.xy.mul(v.aWave.w)
        .add(dn.div(halo).mul(near).mul(0.16))
        .add(dw.div(lw.max(0.01)).mul(tremor).mul(flow).mul(v.aWave.w).mul(0.45))
        .add(vec2(r1, r2).sub(0.5).mul(wake).mul(0.07))
        .toVar();
      const bevel = smoothstep(0.075, 0.0, e).toVar();
      const slope = lean.add(g.mul(0.1)).add(en.mul(bevel).mul(0.6)).toVar();

      // ---- the light on it
      const W = vec3(P, WINDOW_FIELD.z);
      const look = normalize(cameraPosition.sub(W)).toVar();
      const see = vec3(dot(look.xy, T), dot(look.xy, U), look.z.abs()).toVar();
      const n = normalize(vec3(slope.mul(sign(look.z)), 1)).toVar();
      const facing = dot(n, see).clamp(0, 1).toVar();
      const fresnel = pow(facing.oneMinus(), 5).mul(0.9).add(0.05);
      // the thing's own light, a glint where a bevel or a rocking plate turns it to the eye
      const to = way(Q, v.aNear.xy).negate();
      const lamp = vec3(to, v.aNear.w.abs().add(halo.mul(0.1)));
      const far2 = dot(lamp, lamp).div(halo.mul(halo).mul(0.3)).add(1);
      const spec = (p: V3, k: number) => pow(dot(n, normalize(normalize(p).add(see))).max(0), float(k));
      const beam = vec3(dw.negate(), halo.mul(0.3)); // the stream and the shock's seat shine too
      const glint = spec(lamp, 90).mul(v.aNear.z).div(far2).mul(3.4).add(spec(beam, 40).mul(flow.mul(0.8).add(fire.mul(1.9)))).toVar();
      // and the city's strip lights, sliding over each plate as it rocks
      const mirror = n.mul(facing.mul(2)).sub(see);
      const strip = exp(mirror.y.sub(0.16).mul(9).pow(2).negate()).mul(0.9).add(exp(mirror.y.add(0.34).mul(6).pow(2).negate()).mul(0.35)).add(0.06);
      // colours of a thin film, by the angle and its thickness
      const thick = N.sample(Q.mul(0.013).add(r1.mul(0.11))).g.mul(9).add(facing.mul(8)).add(r2.mul(2.2));
      const film = cos(vec3(thick, thick.add(1.9), thick.add(3.4))).mul(vec3(0.3, 0.32, 0.12)).add(vec3(0.42, 0.62, 1));
      const hot = v.aTint.xyz;
      const cool = v.aFar.xyz;
      // lit glass: its light pools on the plates nearest it, more on one than on the next, strongest at
      // the side it comes from and never quite even
      const grain = N.sample(Q.mul(0.19).add(vec2(r2, r1).mul(3)));
      const shaded = (from: V2) => dot(g, normalize(from)).mul(1.5).add(0.42).max(0.04).mul(grain.r.mul(1.1).add(0.3)).add(grain.a.mul(0.12));
      const pool = pow(dot(n, normalize(lamp)).max(0), 3).mul(v.aNear.z).div(far2).mul(r1.mul(0.6).add(0.4)).mul(shaded(to)).mul(0.5)
        .add(fire.mul(exp(lw.div(halo).mul(-1.1))).mul(r2.mul(0.7).add(0.2)).mul(shaded(dw.negate())).mul(0.5));
      const sheen = mix(hot, film, 0.55).mul(strip.mul(fresnel).mul(2.1).add(pool)).add(mix(hot, vec3(1), 0.4).mul(glint)).mul(v.aFeel.w).mul(wake);

      // ---- the current in the seams: a thin jagged thread, not the same in any two of them
      const live = N.sample(vec2(along.mul(0.42).add(r3.mul(7.7)), time.mul(0.31).add(r3.mul(3.1))));
      const crook = live.b.sub(0.5).mul(0.05);
      const thread = (w: number, off2: F) => {
        const wide = max(float(w), px.mul(0.8));
        return smoothstep(wide.add(px), wide.sub(px.mul(0.5)).max(0), e.add(off2).abs()).mul(float(w).div(wide).max(0.28));
      };
      const pulse = smoothstep(0.46, 0.78, live.r).toVar();
      const node = exp(length(vec2(e, float(0.2887).sub(along.abs()))).mul(-34)); // where three seams meet
      const warm = near.mul(1.5).div(far2.sqrt()).add(fire.mul(1.5)).add(flow.mul(0.6)).toVar();
      const heat = warm.mul(r3.mul(r3).mul(1.5).add(0.14)).toVar();
      const seam = thread(0.0105, crook.mul(heat.min(1)))
        .mul(pulse.mul(2.1).add(0.3))
        .add(node.mul(pulse.mul(0.8).add(0.3)))
        .mul(heat)
        .mul(op.oneMinus());
      // what it throws on its plate, and the burning rim of an opening (of the plate, not of the seam:
      // a plate's light has no breaks in it)
      const glow = exp(e.mul(-13)).mul(r1.mul(0.13).add(0.03)).mul(warm).mul(op.oneMinus()).add(rim.mul(wake.mul(0.5).add(0.25)).mul(r1.mul(0.8).add(0.35)));
      const ember = (k: F) => mix(cool, hot, smoothstep(0.03, 0.4, k));
      const spark = mix(ember(heat), vec3(1), smoothstep(0.5, 1.4, heat.mul(pulse)).mul(0.75)).mul(seam).add(ember(warm.mul(0.6)).mul(glow)).mul(v.aFeel.z);

      const soft = smoothstep(1, 0.82, length(P.sub(v.aBox.xy)).div(v.aBox.z));
      const inside = smoothstep(RADIUS + 1, RADIUS - 3, R); // only inside the ring
      const light = spark.mul(there.max(0.35)).add(sheen.mul(there)).mul(soft).mul(inside);
      const glass = smoothstep(0.006, 0.06, wake).mul(there).mul(soft).mul(inside).toVar();
      if (!this.bends) return vec4(light, glass.mul(0.05));

      // ---- the view through it, bent by the slope: a little in the plate, hard at the bevel, where
      // the colours part. Only what lies behind the field is bent
      const turn = lean.mul(0.34).add(g.mul(wake).mul(0.03)).add(en.mul(bevel).mul(0.055)).mul(glass.sqrt());
      const world = vec3(T.mul(turn.x).add(U.mul(turn.y)), 0);
      const view = cameraViewMatrix.mul(vec4(world, 0)).xy;
      const shift = cameraProjectionMatrix.mul(vec4(view, -1, 1)).xy.mul(vec2(0.5, -0.5)).toVar();
      const at = (k: number) => screenUV.add(shift.mul(k)).clamp(0.001, 0.999);
      const behind = linearDepth(viewportDepthTexture(at(1)).x).greaterThanEqual(linearDepth());
      const pick = (k: number) => drawn.sample(select(behind, at(k), screenUV) as unknown as V2);
      const seen = vec3(pick(1.14).r, pick(1).g, pick(0.86).b);
      // the glass takes a little of the light, most where it is seen edge on
      const through = mix(vec3(1), vec3(0.88, 0.96, 1.02), wake.mul(0.5).add(bevel.mul(0.35)));
      return vec4(seen.mul(through).mul(glass).add(light), glass);
    })();
    m.colorNode = shade.xyz;
    m.opacityNode = shade.w;
    return m;
  }

  /** ages everything; hands the patches to the GPU while there are any */
  frame(dt: number) {
    this.frames++;
    let any = false;
    const A = this.data.array as Float32Array;
    KINDS.forEach((k, i) => {
      const q = slots[k];
      const L = q.look;
      let step = dt;
      if (q.clock) {
        const now = q.clock();
        step = Math.min(0.5, Math.max(0, now - q.last));
        q.last = now;
      }
      const glide = (a: number, b: number, up: number, down: number) => a + (b - a) * (1 - Math.exp(-step * (b > a ? up : down)));
      q.near = glide(q.near, q.want, 9, 2.4);
      q.flow = glide(q.flow, q.stream, 5, 1.8);
      for (const h of q.hits) h.age += step;
      const last = q.hits[0].age < q.hits[1].age ? q.hits[0] : q.hits[1];
      // the way opens just before the thing is there, and grows shut once it has gone
      const at = Math.abs(q.off) < L.hole * 1.6 && q.want > 0;
      const after = last.power > 0 && last.age < WAY.hold;
      const ajar = at || after || q.stream > 0;
      if (at || q.stream > 0) [q.wx, q.wy] = [q.x, q.y];
      else if (after) [q.wx, q.wy] = [last.x, last.y];
      q.open = Math.min(1, Math.max(0, q.open + (ajar ? step / WAY.open : -step / WAY.shut)));
      q.want = q.stream = 0; // felt again next frame, or it settles

      const on = busy(q);
      any ||= on;
      // the patch: round everything awake in it
      let size = Math.max(L.halo * 2.3, q.open > 0 ? L.hole + L.cell * 2 : 0, q.flow > 0.004 ? L.hole + L.halo * 4 : 0);
      for (const h of q.hits) if (h.power > 0 && h.age < lasts(L)) size = Math.max(size, Math.hypot(h.x - q.x, h.y - q.y) + Math.min(L.reach, L.speed * h.age * 1.3 + L.cell * 2));
      const shield = RADIUS - Math.hypot(q.x, q.y) < WINDOW_FIELD.top;
      // (round the ring a whole number of plates)
      const cell = shield ? -CIRCUMFERENCE / Math.round(CIRCUMFERENCE / L.cell) : L.cell;
      const [hot, far] = this.tints[i];
      const [a, b] = q.hits;
      const of = (h: Hit) => [h.x, h.y, h.age, h.age < lasts(L) ? h.power : 0];
      A.set(
        [
          ...[q.x, q.y, on ? size : 0, cell],
          ...[q.x, q.y, q.near, q.off],
          ...of(a),
          ...of(b),
          ...[q.wx, q.wy, q.open, L.hole],
          ...[L.speed, L.reach, L.wave, L.rock],
          ...[L.halo, q.flow, L.seam, L.glass],
          ...[hot.r, hot.g, hot.b, L.beat],
          ...[far.r, far.g, far.b, 0],
        ],
        i * STRIDE,
      );
    });
    // drawn (empty) while the loader warms the city, so the first pass does not wait for its shader
    this.mesh.visible = any || this.frames < 60;
    if (this.mesh.visible) this.data.needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") Object.assign(window, { __window: { hit: hitWindow, near: nearWindow, PASS, slots } });
