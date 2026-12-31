import * as THREE from "three/webgpu";
import {
  Fn,
  atan,
  cameraPosition,
  clamp,
  exp,
  float,
  length,
  max,
  min,
  mix,
  mx_fractal_noise_float,
  normalLocal,
  normalView,
  positionLocal,
  positionViewDirection,
  positionWorld,
  select,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { PORTAL } from "../config";
import { noiseTexture } from "./noise";

// The portal in the ring. Not a picture on a disc: the disc is a window, and behind it a throat
// narrowing away into the distance. Each view ray is followed down it: it crosses a few nested
// sheets of swirling energy (cones, hit exactly, so the pattern on them stays crisp and they slide
// against one another as you move: real parallax) and ends on the throat's wall, or, down the
// middle, on the hot glow of the world beyond. On every sheet the energy runs in long streaks
// along a helix, turning (the inner sheets faster, like a whirlpool) and flowing inward, with
// dark smoke between the arms. Its face shivers like a liquid, bending the view through it; its
// edge is ragged plasma where it meets the ring's lip. It bursts open from the middle (`open`),
// throwing a surge of energy out toward the street (Surge) before it settles. Something flying
// through it (Lyra, flight.ts) dents the face as it nears (`near`) and sends a ring of ripples out
// from where it went through (`hit`); diving in after her, the throat pulls (`rush`): its flow
// races and the core swells.

/** the throat: depth (m, virtual) and how far it narrows (fraction of the gate's radius at the far
 *  end); the sheets inside it (fractions of the throat's radius, the last is its wall), how many
 *  per tier; how it twists (turns per metre), turns (turns a second, at the wall) and flows inward
 *  (m/s); its arms; how much the sheets glow and how dark the smoke between the arms is; colours
 *  at the mouth, deeper, deep, the hot core at the end */
export const VORTEX = {
  depth: 46,
  narrow: 0.16,
  sheets: [0.34, 0.5, 0.66, 0.82, 1.0],
  layers: { high: 5, medium: 4, low: 3 },
  twist: 0.03,
  spin: 0.06,
  flow: 7,
  arms: 3,
  glow: 0.3,
  smoke: 0.7,
  mouth: [0.06, 0.6, 1.15],
  mid: [0.1, 0.1, 1.0],
  deep: [0.62, 0.06, 0.95],
  core: [1.5, 0.75, 1.6],
  thread: [0.45, 0.85, 1.25],
  wall: [0.006, 0.007, 0.02],
  rim: [0.55, 0.95, 1.5],
  /** the ring of ripples from where something went through: speed (m/s), wavenumber (rad/m),
   *  the packet's width (m), how fast it dies (1/s), how far it bends the view, its crest's light */
  ripple: { speed: 5.5, k: 2.8, width: 1.3, decay: 0.9, bend: 0.06, glow: [0.5, 0.8, 1.35] },
  /** the dent as something nears: radius (m), how far it bends the view, its light */
  dimple: { radius: 1.5, bend: 0.22, glow: 0.18 },
  /** the pull diving in: the flow and turn that much faster, the core that much brighter and wider */
  rush: { flow: 5, core: 2.4, wide: 2.2 },
};

/** how many radians one pixel spans (the texture's mip level is chosen from it) */
const PIXEL = 0.0012;

const v3 = (a: readonly number[] | number[]) => vec3(a[0], a[1], a[2]);

export class Vortex {
  /** in the gate's frame: origin at the ring's centre, +z out of the portal toward the street */
  readonly frame = new THREE.Group();
  readonly open = uniform(0);
  /** the flash as it bursts, 0..1 decaying */
  readonly burst = uniform(0);
  /** the surge thrown out as it bursts, 0..1..0 */
  readonly surge = uniform(0);
  readonly time = uniform(0);
  /** where something went through the face (gate frame x, y) and how hard (z, 0..1) */
  readonly hit = uniform(new THREE.Vector3());
  /** seconds since it went through */
  readonly hitAge = uniform(99);
  /** where something is nearing the face (x, y) and how close (z, 0..1) */
  readonly near = uniform(new THREE.Vector3());
  /** 0..1: the pull of diving in after it */
  readonly rush = uniform(0);
  /** the flow's own clock: faster while it pulls */
  private flowT = uniform(0);
  private last = -1;
  private toGate = uniform(new THREE.Matrix4());
  private disc: THREE.Mesh;
  private surgeMesh: THREE.Mesh;
  private keep: { dispose(): void }[] = [];

  /** radius: the window's (m); placed in the ring's gate (a caller elsewhere, the social world's
   *  portal, moves the frame itself) */
  constructor(layers: number, radius: number = PORTAL.gate.r) {
    const G = PORTAL.gate;
    this.frame.position.set(0, G.h, -G.y);
    this.frame.rotation.y = Math.PI; // +z out toward the boulevard
    const R = radius;

    // ------------------------------------------------------------------ the window
    const discGeo = new THREE.CircleGeometry(R + 0.1, 160);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const t = this.time;
    const N = texture(noiseTexture());
    const nz = (uv2: THREE.Node<"vec2">) => N.sample(uv2);
    // fixed mip levels where the coordinates wrap round (the angle's seam would pick a wrong mip)
    const nzl = (uv2: THREE.Node<"vec2">, lod: THREE.Node<"float"> | number) => N.sample(uv2).level(typeof lod === "number" ? float(lod) : lod);
    const shade = Fn(() => {
      const P = this.toGate.mul(vec4(positionWorld, 1)).xyz;
      const cam = this.toGate.mul(vec4(cameraPosition, 1)).xyz;
      const d0 = P.sub(cam).normalize();
      // the face: slow liquid ripples bending the view through it
      const rp = P.xy.mul(0.028);
      const e = 0.004;
      const ripple = (o: THREE.Node<"vec2">) => nz(rp.add(o).add(vec2(t.mul(0.011), t.mul(-0.007)))).r.add(nz(rp.mul(1.9).add(o.mul(1.9)).sub(vec2(t.mul(0.017), 0))).g.mul(0.35));
      const h0 = ripple(vec2(0, 0));
      const grad = vec2(ripple(vec2(e, 0)).sub(h0), ripple(vec2(0, e)).sub(h0)).div(e * 22);
      // the ring of ripples from where something went through: a wave packet riding out from it
      const RP = VORTEX.ripple;
      const q = P.xy.sub(this.hit.xy);
      const rq = length(q).max(0.001);
      const xq = rq.sub(this.hitAge.mul(RP.speed));
      const packet = exp(xq.div(RP.width).pow(2).negate());
      const wave = xq.mul(RP.k).sin().mul(packet);
      const strength = exp(this.hitAge.mul(-RP.decay)).mul(this.hit.z).mul(float(1).sub(exp(this.hitAge.mul(-14))));
      const slope = xq.mul(RP.k).cos().mul(RP.k).mul(packet).sub(xq.mul(2 / (RP.width * RP.width)).mul(wave));
      const ringBend = q.div(rq).mul(slope.mul(strength).mul(RP.bend));
      // the dent as it nears: the face bowed in round it
      const DP = VORTEX.dimple;
      const qn = P.xy.sub(this.near.xy);
      const dent = exp(qn.dot(qn).div(-(DP.radius * DP.radius))).mul(this.near.z);
      const dentBend = qn.mul(dent.mul(-2 / (DP.radius * DP.radius) * DP.bend));
      const d = vec3(d0.xy.add(grad.mul(0.035)).add(ringBend).add(dentBend), min(d0.z, -0.14)).normalize();
      const acc = vec3(0).toVar();
      const T = float(1).toVar();
      const D = VORTEX.depth;
      const kz = (1 - VORTEX.narrow) / D;
      const mouth = v3(VORTEX.mouth);
      const mid = v3(VORTEX.mid);
      const deep = v3(VORTEX.deep);
      const sEnd = float(D).div(d.z.negate());
      const toFace = length(P.sub(cam));
      const a2 = d.xy.dot(d.xy);
      const b = P.xy.dot(d.xy);
      const cc = P.xy.dot(P.xy);
      // the sheets, the innermost first (nearest, for a view into it), the wall last
      const sheets = VORTEX.sheets.slice(VORTEX.sheets.length - layers);
      sheets.forEach((k, i) => {
        const isWall = i === sheets.length - 1;
        // where the ray crosses the cone |X| = k R (1 - kz zd): a quadratic in the distance s
        const A = k * R;
        const B = d.z.mul(A * kz);
        const qa = a2.sub(B.mul(B));
        const qb = b.sub(B.mul(A));
        const disc = qb.mul(qb).sub(qa.mul(cc.sub(A * A)));
        const sq = disc.max(0).sqrt();
        const r1 = qb.negate().sub(sq).div(qa);
        const r2 = qb.negate().add(sq).div(qa);
        const lo = min(r1, r2);
        const hi = max(r1, r2);
        const sh = select(lo.greaterThan(0.001), lo, hi);
        const hit = disc.greaterThan(0).and(sh.greaterThan(0.001)).and(sh.lessThan(sEnd)).and(B.mul(sh).add(A).greaterThan(0));
        const X = P.xy.add(d.xy.mul(sh));
        const zd = d.z.negate().mul(sh);
        const f = zd.div(D).clamp(0, 1);
        const rh = length(X).max(0.05);
        // the pattern's mip level from the pixel's footprint there (grazing stretches it along)
        const fp = toFace.add(sh).mul(PIXEL);
        const graze = d.xy.dot(X).div(rh).abs().max(0.04);
        const lodA = fp.mul(7 * 256).div(rh.mul(Math.PI * 2)).log2();
        const lodL = fp.div(graze).mul(0.013 * 256).log2();
        const lod = max(lodA, lodL).sub(0.5).clamp(0, 7);
        // the helix: turning faster the further in (a whirlpool), twisting deeper; flowing inward
        const ph = atan(X.y, X.x).div(Math.PI * 2).add(zd.mul(VORTEX.twist)).sub(this.flowT.mul(VORTEX.spin / Math.sqrt(k))).add(i * 0.37);
        const along = zd.sub(this.flowT.mul(VORTEX.flow)).mul(0.013).add(i * 0.21);
        const warp = nzl(vec2(ph.mul(2), along.mul(0.6)), lod.sub(1).max(0)).r.sub(0.5);
        const arm = ph.mul(VORTEX.arms).add(warp.mul(0.8)).mul(Math.PI * 2).sin().mul(0.5).add(0.5).pow(2);
        const s1 = nzl(vec2(ph.mul(7).add(warp.mul(0.3)), along), lod);
        const s2 = nzl(vec2(ph.mul(19).add(0.3), along.mul(1.6).add(0.5)), lod.add(1));
        const v = s1.r.mul(0.7).add(s2.g.mul(0.3));
        const streak = smoothstep(0.5, 0.9, v);
        const thread = s1.a.mul(s2.a).pow(5).mul(4);
        const g = streak.mul(arm.mul(0.8).add(0.2));
        // deeper: bluer, then violet, lit more by the core
        const tone = mix(mix(mouth, mid, smoothstep(0, 0.12, f)), deep, smoothstep(0.12, 0.55, f)).mul(f.mul(1.4).add(0.5));
        // and, near the far end, the core's own light on them
        const coreLit = v3(VORTEX.core).mul(exp(float(1).sub(f).mul(-4))).mul(0.5);
        const col = tone.add(coreLit).mul(g).add(v3(VORTEX.thread).mul(thread)).mul(VORTEX.glow).mul(this.rush.mul(0.9).add(1));
        if (isWall) {
          acc.addAssign(select(hit, T.mul(col.mul(1.15).add(v3(VORTEX.wall).mul(s1.g.add(0.5)))), vec3(0)));
          T.assign(select(hit, float(0), T));
        } else {
          // dark smoke between the arms, the glow along them; thinner out near the mouth
          const smoke = float(1).sub(arm).mul(smoothstep(0.35, 0.75, s1.g)).mul(VORTEX.smoke);
          const alpha = g.mul(0.55).add(smoke).add(thread.mul(0.2)).clamp(0, 0.9).mul(smoothstep(0.0, 0.08, f)).mul(float(1).sub(f.mul(0.5)));
          acc.addAssign(select(hit, T.mul(col).mul(smoothstep(0.0, 0.08, f)), vec3(0)));
          T.mulAssign(select(hit, float(1).sub(alpha), float(1)));
        }
      });
      // down the middle, the far end: the world beyond, a hot core in a violet halo
      const Xend = P.xy.add(d.xy.mul(sEnd));
      const re = length(Xend).div(R);
      const RU = VORTEX.rush;
      const wide = this.rush.mul(RU.wide).add(1);
      const endGlow = exp(re.div(wide.mul(0.1)).pow(2).mul(-2.0)).mul(3.2).add(exp(re.div(wide.mul(-0.22))).mul(0.4)).mul(this.rush.mul(RU.core).add(1));
      acc.addAssign(T.mul(v3(VORTEX.core).mul(endGlow).add(vec3(0.004, 0.002, 0.012))));
      // the face: a faint sheen where it ripples and at grazing angles
      const fres = float(1).sub(d0.z.abs()).pow(4).mul(0.15);
      acc.addAssign(vec3(0.45, 0.7, 1.0).mul(fres.add(smoothstep(0.35, 1.0, grad.length()).mul(0.06))));
      // light on the ripples' crests, a flash where it went through, the dent glowing round it
      const crest = wave.max(0).mul(strength).mul(0.35).add(exp(rq.mul(rq).div(-1.2)).mul(exp(this.hitAge.mul(-5))).mul(this.hit.z).mul(0.9));
      acc.addAssign(v3(RP.glow).mul(crest.add(dent.mul(DP.glow))));
      // the ragged edge, opening from the middle; plasma along it
      const r0 = length(P.xy);
      const a0 = atan(P.y, P.x).div(Math.PI * 2);
      const rag = nzl(vec2(a0.mul(4), t.mul(0.09)), 0).r.sub(0.5).mul(1.1).add(nzl(vec2(a0.mul(11), t.mul(0.21)), 0).b.sub(0.5).mul(0.45));
      const Rv = this.open.mul(R);
      const er = r0.add(rag.mul(this.open.min(1)));
      const inside = float(1).sub(smoothstep(Rv.sub(0.45), Rv.add(0.05), er));
      const rim = exp(er.sub(Rv.sub(0.24)).div(0.2).pow(2).negate()).mul(this.open.min(1).mul(2).min(1));
      acc.addAssign(v3(VORTEX.rim).mul(rim).mul(rag.mul(0.8).add(1.3)));
      // the burst's flash, brightest in the middle
      acc.addAssign(vec3(0.55, 0.7, 0.9).mul(this.burst).mul(float(1.2).sub(r0.div(R))));
      return vec4(acc, max(inside, rim.mul(0.9)).min(1));
    });
    const out = shade();
    m.colorNode = out.xyz;
    m.opacityNode = out.w;
    this.disc = new THREE.Mesh(discGeo, m);
    this.disc.renderOrder = 4;
    this.frame.add(this.disc);
    this.keep.push(discGeo, m);

    // ------------------------------------------------------------------ the surge
    // a dome of turbulent energy pushed out of the face and drawn back as it bursts open; additive
    // and soft-edged (brightest where seen edge-on), so it reads as a rush of plasma, not a shape
    const dome = new THREE.SphereGeometry(1, 96, 40, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.rotateX(Math.PI / 2); // pole toward +z
    const sm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const reach = this.surge.mul(7.5);
    const pl = positionLocal;
    const flow = mx_fractal_noise_float(vec3(pl.x.mul(1.4), pl.y.mul(1.4), pl.z.mul(2).sub(t.mul(3))), 3, 2.0, 0.5);
    const swell = vec3(pl.x.mul(R * 0.98), pl.y.mul(R * 0.98), pl.z.mul(reach));
    sm.positionNode = swell.add(normalLocal.mul(flow.mul(this.surge).mul(1.1)));
    const facing = normalView.dot(positionViewDirection).abs();
    const edge = float(1).sub(facing).pow(1.4);
    const fl = clamp(flow.mul(0.8).add(0.5), 0, 1);
    sm.colorNode = mix(vec3(0.55, 0.9, 1.3), vec3(0.7, 0.42, 1.25), fl).mul(edge.mul(1.4).add(fl.mul(0.5))).mul(this.surge).mul(0.8);
    sm.opacityNode = float(1);
    this.surgeMesh = new THREE.Mesh(dome, sm);
    this.surgeMesh.renderOrder = 5;
    this.surgeMesh.visible = false;
    this.frame.add(this.surgeMesh);
    this.keep.push(dome, sm);
  }

  update(now: number) {
    this.time.value = now;
    const dt = this.last < 0 ? 0 : Math.min(0.1, Math.max(0, now - this.last));
    this.last = now;
    this.flowT.value += dt * (1 + this.rush.value * VORTEX.rush.flow);
    this.frame.updateMatrixWorld();
    this.toGate.value.copy(this.frame.matrixWorld).invert();
    this.disc.visible = this.open.value > 0.002;
    this.surgeMesh.visible = this.surge.value > 0.002;
  }

  dispose() {
    this.keep.forEach((k) => k.dispose());
  }
}
