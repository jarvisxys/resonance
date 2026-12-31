import * as THREE from "three/webgpu";
import { atan, exp, float, mix, mx_noise_float, normalize, sin, smoothstep, texture, vec2, vec3 } from "three/tsl";
import { noiseTexture } from "../portal/fx/noise";

// The portal's event horizon as a flat sheet of energy (his ref: the gate's shimmering face), lit
// like water with light passing through it. Its surface is a smooth height field: three octaves of
// slowly churning swell (analytic noise: the 8-bit noise texture's steps read as static once lit),
// and rings running out from the middle, pushed about by the swell. Light is gathered where the
// surface curves, so a moving web of bright caustic lines plays over it, thickest and brightest in
// the middle (where it glows near white); the rings shade it lighter and darker as they run out and
// their crests catch small glints, over a luminous blue body that deepens to violet at the ring, a
// neon tint drifting through. It has no depth (that is the front's: the throat, portal/fx/vortex.ts),
// so seen from behind it reads as the back of the portal. The tunnel's exit (tunnel.ts) is the same
// sheet seen from inside, thin enough that the plaza shows through it, bent by its swell.

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = [number, number, number];

export const HORIZON = {
  /** the swell: each octave's size (m), weight, and how fast it churns (1/s) */
  swell: [
    [1.5, 1.0, 0.14],
    [0.62, 0.45, 0.24],
    [0.3, 0.2, 0.4],
  ] as [number, number, number][],
  /** how far the swell pushes the rings about (m per unit of swell) */
  warp: 0.2,
  /** the rings out from the middle: wavenumber (rad/m), speed (m/s), height (in units of the swell) */
  rings: { k: 7.0, speed: 0.45, height: 0.12 },
  /** the caustic web: how strongly the surface's curves gather light (more: more and bigger loops),
   *  how thin its lines are (smaller: thinner), how bright they are, and the glow gathered round them */
  focus: 0.06,
  line: 0.2,
  web: 0.9,
  gather: 0.08,
  /** the glints on the crests: how steep the surface reads to the light, how tight the glints are */
  steep: 0.24,
  glint: 90,
  /** how far its swell bends what is seen through it (m per unit of slope) */
  bend: 0.03,
  /** colours: the caustics and glints, the body in the middle and at the ring, past it, the neon */
  fleck: [0.7, 0.88, 1.25] as V3,
  core: [0.36, 0.6, 1.1] as V3,
  body: [0.05, 0.22, 0.66] as V3,
  rim: [0.12, 0.06, 0.42] as V3,
  neon: [0.85, 0.25, 0.95] as V3,
  /** the ragged edge where the sheet meets the ring's lip */
  edge: [0.4, 0.7, 1.3] as V3,
};

const v3 = (a: V3) => vec3(a[0], a[1], a[2]);

/**
 * The sheet at (x, y) (m from its centre), radius R, time t. light: what it glows (vec3); flecks:
 * how much caustic and glint light it carries there; bend: which way it bends what is seen through
 * it (m, in its own plane); inside: 1 on the sheet, 0 past its ragged edge; edge: the light along
 * that edge; core: its glowing middle (1 there, 0 out at the ring); rn: the radius as a fraction of
 * R. web: false skips the caustics (a third of the cost: for the low tier). Call inside an Fn.
 */
export function horizon(x: F, y: F, R: number, t: F, opts: { core?: number; web?: boolean } = {}) {
  const H = HORIZON;
  /** how strong its glowing middle is (the tunnel's sheet keeps it low: the plaza must show) */
  const C = opts.core ?? 1;
  const withWeb = opts.web ?? true;
  const N = texture(noiseTexture());
  const p = vec2(x, y);
  const rho = p.length().max(1e-3);
  const rn = rho.div(R);
  const core = exp(rn.mul(rn).mul(-4.0));
  // the surface: churning swell, and the rings running out from the middle (pushed about by it)
  const height = (q: V2) => {
    let sw: F = float(0);
    H.swell.forEach(([size, w, rate], i) => {
      sw = sw.add(mx_noise_float(vec3(q.div(size), t.mul(rate).add(i * 7.3))).mul(w));
    });
    const r = q.length().add(sw.mul(H.warp));
    return sw.add(sin(r.mul(H.rings.k).sub(t.mul(H.rings.speed * H.rings.k))).mul(H.rings.height));
  };
  const e = 0.04;
  const h0 = height(p);
  const hxp = height(p.add(vec2(e, 0)));
  const hyp = height(p.add(vec2(0, e)));
  let slope: V2;
  let web: F = float(0);
  if (withWeb) {
    const hxm = height(p.sub(vec2(e, 0)));
    const hym = height(p.sub(vec2(0, e)));
    const hxy = height(p.add(vec2(e, e)));
    slope = vec2(hxp.sub(hxm), hyp.sub(hym)).div(2 * e);
    // light through it lands where its curves send it: brightest where they focus it to a line (the
    // map p -> p + focus * slope folds, its Jacobian crossing zero)
    const f = H.focus / (e * e);
    const dxx = hxp.add(hxm).sub(h0.mul(2)).mul(f);
    const dyy = hyp.add(hym).sub(h0.mul(2)).mul(f);
    const dxy = hxy.sub(hxp).sub(hyp).add(h0).mul(f);
    const J = dxx.add(1).mul(dyy.add(1)).sub(dxy.mul(dxy));
    web = exp(J.div(H.line).pow(2).negate()).mul(H.web).add(float(1).div(J.abs().max(0.3)).sub(1).max(0).mul(H.gather));
  } else {
    slope = vec2(hxp.sub(h0), hyp.sub(h0)).div(e);
  }
  // the crests catch the light: small glints where the surface tilts toward it
  const n = normalize(vec3(slope.mul(-H.steep), 1));
  const glint = n.dot(normalize(vec3(-0.2, 0.35, 1))).max(0).pow(H.glint);
  // the body: luminous blue, brighter in the middle, violet at the ring; neon drifting through
  const out = smoothstep(0.3, 1.0, rn);
  const patch = N.sample(p.mul(0.07).add(vec2(t.mul(0.004), 0.31))).b;
  const bodyC = mix(mix(v3(H.core), v3(H.body), smoothstep(0.0, 0.6, rn)), v3(H.rim), out.mul(out)).add(v3(H.neon).mul(smoothstep(0.6, 0.85, patch).mul(out.mul(0.35).add(0.05))));
  const glow = core.mul(0.42 * C).add(0.15).mul(out.oneMinus().mul(0.55).add(0.45));
  // (the rings' own shading on the body: lighter on the slopes facing the middle)
  const shade = slope.dot(p.div(rho)).mul(-0.2).add(1).max(0.4);
  // (and a satin sheen on the flanks that face the light, above)
  const sheen = smoothstep(0.2, 1.4, slope.dot(vec2(0.45, -0.9)));
  const flecks = web.mul(core.mul(1.1 * C).add(0.35)).add(glint.mul(core.mul(0.8 * C).add(0.3)));
  const light = bodyC
    .mul(glow.mul(shade))
    .add(v3(H.core).mul(sheen.mul(core.mul(0.25 * C).add(0.08))))
    .add(v3(H.fleck).mul(flecks))
    .add(vec3(0.85, 0.92, 1.0).mul(core.mul(core).mul(core).mul(0.14 * C)));
  // the ragged edge inside the ring's lip (the lip hides most of it)
  const ang = atan(y, x).div(Math.PI * 2);
  const rag = N.sample(vec2(ang.mul(5), t.mul(0.07))).level(float(0)).r.sub(0.5).mul(0.12).add(N.sample(vec2(ang.mul(13), t.mul(0.17))).level(float(0)).b.sub(0.5).mul(0.05));
  const er = rho.add(rag);
  const inside = float(1).sub(smoothstep(R - 0.16, R + 0.02, er));
  const edge = exp(er.sub(R - 0.1).div(0.07).pow(2).negate());
  const bend = slope.mul(H.bend);
  return { light, flecks, bend, inside, edge, core, rn };
}

/** the sheet's edge light, and its flecks' colour, for callers that add them themselves */
export const horizonEdge = () => v3(HORIZON.edge);
export const horizonFleck = () => v3(HORIZON.fleck);
