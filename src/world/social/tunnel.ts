import * as THREE from "three/webgpu";
import {
  Fn,
  atan,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  exp,
  float,
  linearDepth,
  max,
  mix,
  modelViewMatrix,
  positionGeometry,
  positionWorld,
  screenUV,
  select,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  viewportDepthTexture,
  viewportTexture,
} from "three/tsl";
import { noiseTexture } from "../portal/fx/noise";
import { LAYER, SOCIAL, TUNNEL, type V3 } from "./config";
import { horizon, horizonEdge } from "./horizon";

// The tunnel through the portal (refs 03, 04 in Pinterest/05_mood-light-fx/wormhole-uplink): a
// passage of streaming filaments arching over a wet floor, violet at the far end, teal shot with
// gold toward the exit. As in the city's portal (portal/fx/vortex.ts) it is not painted on a
// surface: each view ray is followed out through a few nested layers of energy, hit exactly (so
// they slide against one another as she flies: real parallax), and ends on the wall. At the exit
// the filaments turn the corner onto an end wall and drain into the ring in a spiral, brightest at
// its lip; across the ring hangs the portal's event horizon seen from inside (horizon.ts): the
// plaza shows through it, bent and shimmering as its rings pass, threads of light drifting over
// it, stronger as she nears. The wet floor mirrors all of it (floor.ts draws it again from below
// the floor, rays starting where they come up through it), the plaza through the ring included.

type F = THREE.Node<"float">;
type V = THREE.Node<"vec3">;

/** each layer's arch (centre height a, radius r): through (+-w, 0) with its top at the given height */
export const ARCHES = TUNNEL.tops.map((h) => {
  const w = TUNNEL.w;
  const a = (h * h - w * w) / (2 * h);
  return { a, r: h - a };
});
/** the tunnel ends on a wall just behind the ring (whose tube reaches 0.24 m back) */
export const Z_EXIT = SOCIAL.gate.z - 0.3;
export const Z_BACK = Z_EXIT - TUNNEL.len;
/** the opening in the end wall (m from the gate's centre): hidden behind the ring's tube */
const R_OPEN = SOCIAL.gate.r + 0.1;
/** what the floor's mirror shows through the ring (the plaza, which it cannot trace): its glow */
const PLAZA_GLOW: V3 = [0.2, 0.1, 0.36];

/** radians a pixel spans (the pattern's mip level comes from it) */
const PIXEL = 0.0012;
const v3 = (a: V3) => vec3(a[0], a[1], a[2]);

/**
 * The tunnel's light along the ray o + t d (o inside it, above its floor; d unit), with its
 * opacity. dist0: how far the ray has already come (a reflected ray: from the eye to the floor), for
 * the pattern's mip level; lodBias blurs it (a rough floor). Call inside an Fn.
 */
export function tunnelLight(o: V, d: V, dist0: F, lodBias: F, flowT: F, layers: number) {
  const N = texture(noiseTexture());
  const nzl = (p: THREE.Node<"vec2">, lod: F) => N.sample(p).level(lod);
  const acc = vec3(0).toVar();
  const T = float(1).toVar();
  const A = d.x.mul(d.x).add(d.y.mul(d.y)).max(1e-5);
  const sheets = ARCHES.slice(ARCHES.length - layers);
  sheets.forEach(({ a, r }, i) => {
    const isWall = i === sheets.length - 1;
    // leaving the arch x^2 + (y - a)^2 = r^2 from inside it: the larger root
    const oy = o.y.sub(a);
    const B = o.x.mul(d.x).add(oy.mul(d.y));
    const C = o.x.mul(o.x).add(oy.mul(oy)).sub(r * r);
    const t = B.negate().add(B.mul(B).sub(A.mul(C)).max(0).sqrt()).div(A);
    const X = o.add(d.mul(t));
    const hit = X.z.lessThan(Z_EXIT).and(X.z.greaterThan(Z_BACK)).and(X.y.greaterThan(-0.02));
    const ry = X.y.sub(a);
    // round the arch (m from its top), twisting down the tunnel; along it, flowing to the exit
    const s = atan(X.x, ry).mul(r).add(X.z.mul(TUNNEL.twist * Math.PI * 2 * r));
    const u = X.z.sub(flowT.mul(TUNNEL.flow));
    const f = X.z.sub(Z_BACK).div(TUNNEL.len).clamp(0, 1);
    // mip level from the pixel's footprint there; grazing stretches it along the tunnel
    const fp = dist0.add(t).mul(PIXEL);
    const cosg = d.x.mul(X.x).add(d.y.mul(ry)).div(r).abs().max(0.04);
    const lod = max(fp.mul(0.35 * 256).log2(), fp.div(cosg).mul(0.012 * 256).log2()).sub(0.5).add(lodBias).clamp(0, 7);
    const warp = nzl(vec2(s.mul(0.05).add(i * 0.31), u.mul(0.004)), lod.sub(2).max(0)).r.sub(0.5);
    const s1 = nzl(vec2(s.mul(0.35).add(warp.mul(1.4)), u.mul(0.012).add(i * 0.21)), lod);
    const s2 = nzl(vec2(s.mul(0.9).add(warp.mul(0.6)).add(0.37), u.mul(0.02).add(0.5)), lod.add(1));
    const band = smoothstep(0.32, 0.72, nzl(vec2(s.mul(0.055).add(i * 0.17), u.mul(0.0028)), lod.sub(3).max(0)).b);
    const streak = smoothstep(0.6, 0.95, s1.r.mul(0.7).add(s2.g.mul(0.3)));
    const thread = s1.a.mul(s2.a).pow(6).mul(4.5);
    const g = streak.mul(band.mul(0.9).add(0.1));
    const tone = mix(mix(v3(TUNNEL.far), v3(TUNNEL.mid), smoothstep(0, 0.5, f)), v3(TUNNEL.near), smoothstep(0.5, 1, f));
    const gold = smoothstep(0.8, 0.95, s2.b).mul(f.mul(0.8).add(0.2)).mul(band);
    const exitLit = tone.mul(exp(float(Z_EXIT).sub(X.z).div(-TUNNEL.exitGlow * 0.4))).mul(0.6);
    const col = tone
      .mul(g)
      .add(tone.mul(1.3).add(v3(TUNNEL.thread).mul(0.35)).mul(thread))
      .add(v3(TUNNEL.gold).mul(gold.mul(0.8)))
      .add(exitLit.mul(g.add(0.15)))
      .mul(TUNNEL.glow);
    if (isWall) {
      acc.addAssign(select(hit, T.mul(col.mul(0.7).add(v3(TUNNEL.wall).mul(s1.g.add(0.5)))), vec3(0)));
      T.assign(select(hit, float(0), T));
    } else {
      // dark smoke between the bright bands, glow along them
      const smoke = float(1).sub(band).mul(smoothstep(0.35, 0.75, s1.g)).mul(TUNNEL.smoke);
      const alpha = g.mul(0.55).add(smoke).add(thread.mul(0.2)).clamp(0, 0.9);
      acc.addAssign(select(hit, T.mul(col), vec3(0)));
      T.mulAssign(select(hit, float(1).sub(alpha), float(1)));
    }
  });
  // out through an end: at the exit its end wall, or through the ring the plaza's glow (the eye
  // sees the plaza itself there: Tunnel's veil); at the far end, violet dark
  const dz = select(d.z.abs().lessThan(1e-4), float(1e-4), d.z);
  const tE = float(Z_EXIT).sub(o.z).div(dz);
  const tB = float(Z_BACK).sub(o.z).div(dz);
  const E = o.add(d.mul(tE));
  const Bk = o.add(d.mul(tB));
  const rhoB = vec2(Bk.x, Bk.y.sub(2.5)).length();
  const face = endWall(E.x, E.y, dist0.add(tE.abs()), lodBias, flowT);
  const exitL = face.light.mul(float(1).sub(face.open)).add(v3(PLAZA_GLOW).add(face.haze).mul(face.open));
  const backL = v3(TUNNEL.far).mul(exp(rhoB.div(-3)).mul(0.3));
  acc.addAssign(T.mul(select(d.z.greaterThan(0), exitL, backL)));
  return acc;
}

/**
 * The end wall at the exit, at (x, y) on its plane, seen from dist away: the filaments turned onto
 * it, draining into the ring in a spiral (flowing inward, turning), lit by the light pouring out
 * round the lip, gold threads through them, dark smoke between. open: 1 through the ring; haze: the
 * light over the opening, thickest at the lip. Call inside an Fn.
 */
function endWall(x: F, y: F, dist: F, lodBias: F, flowT: F) {
  const N = texture(noiseTexture());
  const gx = x.sub(SOCIAL.gate.x);
  const gy = y.sub(SOCIAL.gate.y);
  const rho = vec2(gx, gy).length().max(1e-3);
  // the angle in turns: every multiple of it below is a whole number, so the pattern meets itself
  // across the seam behind the angle's wrap (and the mip levels are explicit, so no seam either)
  const phi = atan(gy, gx).div(Math.PI * 2);
  const lr = rho.div(R_OPEN).max(1).log(); // 0 at the lip, growing outward
  const toLip = rho.sub(R_OPEN).max(0);
  // the pixel's footprint across the spiral (9 streaks a turn) sets the mip level
  const lod = dist.mul(PIXEL * 256 * 9).div(rho.mul(Math.PI * 2)).log2().sub(0.5).add(lodBias).clamp(0, 7);
  const spin = flowT.mul(0.035);
  const v = lr.mul(0.9).add(flowT.mul(0.5));
  const warp = N.sample(vec2(phi.mul(3).add(spin), lr.mul(0.35).add(flowT.mul(0.08)))).level(lod.sub(2).max(0)).r.sub(0.5);
  const s1 = N.sample(vec2(phi.mul(9).add(lr.mul(1.5)).add(spin).add(warp.mul(0.9)), v.mul(0.3))).level(lod);
  const s2 = N.sample(vec2(phi.mul(19).add(lr.mul(3)).add(spin.mul(2)).add(0.37), v.mul(0.55).add(0.5))).level(lod.add(1));
  const band = smoothstep(0.3, 0.7, N.sample(vec2(phi.mul(4).add(spin.mul(0.5)), lr.mul(0.2).add(0.13))).level(lod.sub(3).max(0)).b);
  const streak = smoothstep(0.5, 0.9, s1.r.mul(0.7).add(s2.g.mul(0.3)));
  const thread = s1.a.mul(s2.a).pow(6).mul(4);
  const gold = smoothstep(0.8, 0.95, s2.b).mul(band);
  // the light pouring out round the lip: white-teal there, the tunnel's near teal further out
  const lip = exp(toLip.div(-0.85));
  const tone = mix(v3(TUNNEL.exit).mul(0.55), v3(TUNNEL.near), smoothstep(0.1, 1.8, toLip));
  const g = streak.mul(band.mul(0.85).add(0.15));
  const smoke = float(1).sub(band).mul(smoothstep(0.35, 0.75, s1.g)).mul(TUNNEL.smoke);
  // as bright as the layered walls round it (where they meet it), brighter toward the lip
  const light = tone
    .mul(g.mul(lip.mul(5).add(4.2)).add(float(0.3).add(lip.mul(lip).mul(1.4)).mul(float(1).sub(smoke.mul(0.6)))))
    .add(tone.mul(1.3).add(v3(TUNNEL.thread).mul(0.35)).mul(thread))
    .add(v3(TUNNEL.gold).mul(gold.mul(0.8)))
    .mul(TUNNEL.glow)
    .add(v3(TUNNEL.wall).mul(s1.g.add(0.5)));
  // the opening: no hard edge to it (the ring's tube hides where the wall stops)
  const open = float(1).sub(smoothstep(R_OPEN - 0.06, R_OPEN, rho));
  // over it, the lip's light thinning inward, the filaments spilling over the lip and fading
  const inward = smoothstep(R_OPEN - 1.3, R_OPEN, rho);
  const haze = tone.mul(inward.mul(inward).mul(g.mul(1.6).add(0.35)).add(0.04)).mul(TUNNEL.glow);
  return { light, open, haze, inward };
}

/** how the floor of the tunnel is lit by its walls at (x, z): a soft tint in their colour, brighter
 *  where they come down to it and toward the exit */
export function tunnelTint(x: F, z: F) {
  const f = z.sub(Z_BACK).div(TUNNEL.len).clamp(0, 1);
  const tone = mix(mix(v3(TUNNEL.far), v3(TUNNEL.mid), smoothstep(0, 0.5, f)), v3(TUNNEL.near), smoothstep(0.5, 1, f));
  const edge = smoothstep(TUNNEL.w - 2, TUNNEL.w, x.abs());
  return tone.mul(edge.mul(0.09).add(0.025)).add(v3(TUNNEL.exit).mul(exp(float(Z_EXIT).sub(z).div(-4)).mul(0.05)));
}

const MOTES = 700;

export class Tunnel {
  /** layer 1: in the floor's mirror only while she is in it */
  readonly group = new THREE.Group();
  /** the flow's clock (s) */
  readonly flowT = uniform(0);
  private keep: { dispose(): void }[] = [];

  constructor(layers: number, opts: { refract: boolean }) {
    const { a, r } = ARCHES[0];
    // the innermost arch as a closed tube (the camera inside it), capped at both ends: every view
    // ray from inside reaches a fragment, whose shading follows the ray out through the layers
    const len = TUNNEL.len;
    const tube = new THREE.CylinderGeometry(r, r, len, 96, 1, true);
    tube.rotateX(Math.PI / 2);
    tube.translate(0, a, Z_BACK + len / 2);
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    m.colorNode = Fn(() => {
      const d = positionWorld.sub(cameraPosition).normalize();
      // the floor's mirror draws it from below the floor: such a ray starts where it comes up
      // through the floor (inside every arch), already that far from the eye
      const below = cameraPosition.y.lessThan(0);
      const tf = cameraPosition.y.negate().div(d.y.max(1e-4));
      const o = select(below, cameraPosition.add(d.mul(tf)), cameraPosition);
      return tunnelLight(o, d, select(below, tf, float(0)), select(below, float(1), float(0)), this.flowT, layers);
    })();
    const shell = new THREE.Mesh(tube, m);
    shell.frustumCulled = false;
    this.group.add(shell);
    // the far end closed (the same light: violet dark down there)
    const capGeo = new THREE.CircleGeometry(r, 96);
    capGeo.translate(0, a, Z_BACK);
    const cap = new THREE.Mesh(capGeo, m);
    cap.frustumCulled = false;
    this.group.add(cap);
    this.keep.push(tube, capGeo, m);

    // the exit: the end wall round the ring (opaque), facing back down the tunnel
    const G = SOCIAL.gate;
    const wallGeo = new THREE.RingGeometry(R_OPEN - 0.04, 7.4, 160, 1);
    wallGeo.rotateY(Math.PI);
    wallGeo.translate(G.x, G.y, Z_EXIT);
    const wm = new THREE.MeshBasicNodeMaterial({ fog: false });
    wm.colorNode = Fn(() => endWall(positionWorld.x, positionWorld.y, positionWorld.sub(cameraPosition).length(), float(0), this.flowT).light)();
    const wall = new THREE.Mesh(wallGeo, wm);
    wall.frustumCulled = false;
    this.group.add(wall);
    // and across the opening the portal's horizon seen from inside (premultiplied): the plaza
    // through it, bent by its rings (`refract`: the picture drawn so far is read back and sampled
    // where the sheet bends the view), its threads of light drifting over it; without refract the
    // sheet is drawn thin over the plaza
    const veilGeo = new THREE.CircleGeometry(R_OPEN, 160);
    veilGeo.rotateY(Math.PI);
    veilGeo.translate(G.x, G.y, Z_EXIT + 0.01);
    const vm = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    // (one per render target: the eye's picture, the floor's mirror's)
    const drawn = viewportTexture();
    const veil = Fn(() => {
      const P = positionWorld;
      const dist = P.sub(cameraPosition).length();
      const f = endWall(P.x, P.y, dist, float(0), this.flowT);
      const h = horizon(P.x.sub(G.x), P.y.sub(G.y), R_OPEN, this.flowT, { core: 0.3, web: opts.refract });
      // nearer, the sheet is stronger and bends the view more
      const near = smoothstep(46, 5, dist);
      const sheet = h.light
        .mul(near.mul(0.32).add(0.1))
        .add(horizonEdge().mul(h.edge.mul(0.45)))
        .add(f.haze.mul(0.8));
      if (!opts.refract) return vec4(sheet, h.flecks.mul(0.08).add(0.08).add(f.inward.mul(f.inward).mul(0.25)).min(0.5));
      // where a bend in the sheet's plane moves this point on the screen (the camera's projection)
      const toScreen = (w: V) => {
        const c = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(w, 1));
        return c.xy.div(c.w).mul(vec2(0.5, -0.5)).add(0.5);
      };
      const here = toScreen(P);
      const shift = (b: THREE.Node<"vec2">) => toScreen(P.add(vec3(b.x, b.y, 0))).sub(here);
      const b = h.bend.mul(near.mul(0.7).add(0.3));
      // the colours part a little toward the edge
      const split = h.rn.pow(3).mul(0.35).add(0.06);
      const uvG = screenUV.add(shift(b)).clamp(0.001, 0.999);
      // only what lies behind the sheet is bent (Lyra in front of it is not smeared into it)
      const behind = linearDepth(viewportDepthTexture(uvG).x).greaterThanEqual(linearDepth());
      const pick = (u: THREE.Node<"vec2">) => select(behind, u.clamp(0.001, 0.999), screenUV);
      const seen = vec3(
        drawn.sample(pick(screenUV.add(shift(b.mul(split.add(1)))))).r,
        drawn.sample(pick(uvG)).g,
        drawn.sample(pick(screenUV.add(shift(b.mul(float(1).sub(split)))))).b,
      );
      return vec4(seen.mul(vec3(0.86, 0.95, 1.06)).add(sheet), 1);
    })();
    vm.colorNode = veil.xyz;
    vm.opacityNode = veil.w;
    const veilMesh = new THREE.Mesh(veilGeo, vm);
    veilMesh.frustumCulled = false;
    veilMesh.renderOrder = 2;
    this.group.add(veilMesh);
    this.keep.push(wallGeo, wm, veilGeo, vm);

    // motes drifting in it, gold and teal: they stream past as she flies (parallax, speed)
    const quad = new THREE.PlaneGeometry(2, 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute("position", quad.getAttribute("position"));
    geo.setAttribute("uv", quad.getAttribute("uv"));
    const at = new Float32Array(MOTES * 4);
    for (let i = 0; i < MOTES; i++) {
      // anywhere inside the innermost arch, above the floor
      let x = 0;
      let y = 0;
      do {
        x = (Math.random() * 2 - 1) * r;
        y = Math.random() * (a + r);
      } while (x * x + (y - a) ** 2 > r * r * 0.92 || y < 0.15);
      at.set([x, y, Z_BACK + Math.random() * len, Math.random()], i * 4);
    }
    geo.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 4));
    geo.instanceCount = MOTES;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const aAt = attribute("aAt", "vec4");
    const t = this.flowT;
    const p = vec3(aAt.x.add(t.mul(0.7).add(aAt.w.mul(40)).sin().mul(0.15)), aAt.y.add(t.mul(0.5).add(aAt.w.mul(17)).cos().mul(0.1)), aAt.z);
    const pv = modelViewMatrix.mul(vec4(p, 1)).xyz;
    const size = aAt.w.mul(0.03).add(0.012);
    const mm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    mm.vertexNode = cameraProjectionMatrix.mul(vec4(pv.xy.add(positionGeometry.xy.mul(size)), pv.z, 1));
    const q = uv().sub(0.5).mul(2);
    const dot = exp(q.dot(q).mul(-4));
    const f = aAt.z.sub(Z_BACK).div(len);
    const gold = smoothstep(0.55, 0.9, aAt.w);
    mm.colorNode = mix(mix(v3(TUNNEL.far), v3(TUNNEL.near), f).mul(1.6), v3(TUNNEL.gold).mul(1.4), gold).mul(dot).mul(t.mul(3).add(aAt.w.mul(30)).sin().mul(0.35).add(0.65));
    const motes = new THREE.Mesh(geo, mm);
    motes.frustumCulled = false;
    motes.renderOrder = 3;
    this.group.add(motes);
    this.keep.push(quad, geo, mm);

    this.group.traverse((o) => o.layers.set(LAYER.tunnel));
  }

  update(dt: number) {
    this.flowT.value += dt;
  }

  dispose() {
    this.keep.forEach((k) => k.dispose());
  }
}
