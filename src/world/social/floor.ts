import * as THREE from "three/webgpu";
import { Fn, If, cameraPosition, exp, float, floor, fract, hash, mix, select, positionWorld, reflector, screenUV, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import { noiseTexture } from "../portal/fx/noise";
import { LAYER, SOCIAL, TUNNEL } from "./config";
import { Z_BACK, Z_EXIT, tunnelTint } from "./tunnel";

// The wet floor (the one thing he kept from the first try): dark slate tiles after rain, puddles
// that are true mirrors, damp stone between them that only sheens, drizzle rippling the puddles.
// Everything is mirrored by a planar reflection (three's reflector: the scene drawn again from
// below), blurred by the stone's roughness through its mips: the plaza and Lyra, and in the tunnel
// the tunnel too (its walls, the end wall, the plaza through the ring). Each display's glass and
// the sign throw a pool of their light on it; the tunnel's walls tint it.

type F = THREE.Node<"float">;

type Level = THREE.UniformNode<"float">;
/** a display's light on the floor: where (x, z), its face's direction along the floor, colour, level */
export type Spill = { x: number; z: number; tx: number; tz: number; color: THREE.Color; level: Level };
const sq = (x: F) => x.mul(x);

export class Floor {
  readonly mesh: THREE.Mesh;
  /** the mirror's anchor (add to the scene) */
  readonly target: THREE.Object3D;
  /** 0..1: in the tunnel's part of the floor, mirror the tunnel (only while it is drawn) */
  readonly tunnelOn = uniform(0);
  /** the open portal's light on the floor */
  readonly gateGlow = uniform(1);
  /** the back of its horizon's light, behind it (off while she flies in) */
  readonly backGlow = uniform(1);
  readonly time = uniform(0);
  private refl: ReturnType<typeof reflector>;
  private keep: { dispose(): void }[] = [];

  constructor(opts: { resolution: number; spills: Spill[] }) {
    const S = SOCIAL;
    const refl = reflector({ resolutionScale: opts.resolution, generateMipmaps: true, bounces: false });
    refl.target.rotateX(-Math.PI / 2);
    this.refl = refl;
    this.target = refl.target;

    const N = texture(noiseTexture());
    const t = this.time;
    const m = new THREE.MeshBasicNodeMaterial();
    m.colorNode = Fn(() => {
      const P = positionWorld.xz;
      const view = positionWorld.sub(cameraPosition);
      const dist = view.length();
      const V = view.div(dist);
      // tiles: slate, each a little different, thin dark seams
      const tc = P.div(S.floor.tile);
      const cell = floor(tc);
      const lc = fract(tc);
      const lm = lc.min(lc.oneMinus());
      const edge = lm.x.min(lm.y); // distance to the nearest seam, in tiles
      const seam = smoothstep(0.004, 0.018, edge);
      const tv = hash(cell.x.add(cell.y.mul(157.3)));
      const grain = N.sample(P.mul(0.37)).g;
      // puddles: where the floor dips, mirror-wet; damp stone round them
      const pud = N.sample(P.mul(0.021).add(vec2(0.3, 0.7))).r.mul(0.75).add(N.sample(P.mul(0.067)).b.mul(0.25));
      // in the tunnel's part of the floor while it is drawn (no rain falls there; a film of water
      // lies over all of it, so its walls are mirrored the length of it)
      const inTunnel = P.y.lessThan(Z_EXIT).and(P.y.greaterThan(Z_BACK)).and(P.x.abs().lessThan(TUNNEL.w));
      const tunnelHere = this.tunnelOn.greaterThan(0.5).and(inTunnel);
      const wet = smoothstep(S.floor.puddles - 0.04, S.floor.puddles + 0.06, pud)
        .mul(seam.mul(0.6).add(0.4))
        .max(select(tunnelHere, float(0.72), float(0)));
      // drizzle: a drop now and then in each cell of two offset grids, a small ring spreading from it
      const ringSlope = vec2(0).toVar();
      const ringLight = float(0).toVar();
      const rainy = select(tunnelHere, float(0), float(S.rain.ripples));
      [0, 0.5].forEach((o, k) => {
        const g = P.div(0.62).add(o);
        const c = floor(g);
        const h = hash(c.x.mul(12.9898).add(c.y.mul(78.233)).add(k * 3.1));
        const h2 = hash(c.x.mul(39.346).add(c.y.mul(11.135)).add(k * 1.7));
        const period = h.mul(0.6).add(0.7);
        const age = fract(t.div(period).add(h.mul(7.1))).mul(period);
        const ctr = c.add(vec2(h, h2).mul(0.6).add(0.2));
        const q = g.sub(ctr).mul(0.62);
        const rq = q.length().max(1e-3);
        const x = rq.sub(age.mul(0.3));
        const fade = float(1).sub(age.div(0.55)).max(0).mul(rainy);
        const ring = exp(sq(x.div(0.018)).negate()).mul(fade.mul(fade));
        ringSlope.addAssign(q.div(rq).mul(x.mul(-2 / (0.018 * 0.018)).mul(ring).mul(0.0009)));
        ringLight.addAssign(ring);
      });
      const micro = vec2(N.sample(P.mul(1.9)).r.sub(0.5), N.sample(P.mul(1.9).add(0.5)).g.sub(0.5));
      const bend = ringSlope.mul(wet).add(micro.mul(float(1).sub(wet).mul(0.05).add(0.004)));
      const rough = mix(float(0.62), float(0.04), wet);
      // fresnel (water), stronger toward the horizon
      const cosV = V.y.negate().max(0.02);
      const fres = float(0.04).add(float(0.96).mul(float(1).sub(cosV).pow(5)));
      const reflect = mix(float(0.22), float(1.0), wet).mul(fres.mul(0.85).add(0.15));
      // the mirror, bent by the ripples, blurred by the stone
      refl.uvNode = screenUV.flipX().add(bend.mul(vec2(1, -1)).mul(0.9));
      const mirror = refl.level(rough.mul(6)).rgb;
      // in the tunnel, its walls' light on the stone
      const tint = vec3(0).toVar();
      If(tunnelHere, () => {
        tint.assign(tunnelTint(P.x, P.y));
      });
      // light on the stone: a little sky, each display's pool, the sign, the portal
      const lit = vec3(0.012, 0.009, 0.022).add(tint).toVar();
      opts.spills.forEach(({ x, z, tx, tz, color, level }) => {
        const d = P.sub(vec2(x, z));
        const along = d.x.mul(tx).add(d.y.mul(tz));
        const across = d.x.mul(-tz).add(d.y.mul(tx));
        const pool = exp(sq(along.div(1.8)).add(sq(across.div(2.5))).negate())
          .mul(0.55)
          .add(exp(sq(along.div(1.25)).add(sq(across.div(0.6))).negate()).mul(0.5));
        lit.addAssign(vec3(color.r, color.g, color.b).mul(pool.mul(level.mul(0.85).add(0.15))));
      });
      const sd = P.sub(vec2(0, S.sign.z - 2));
      const signPool = exp(sq(sd.x.div(10)).add(sq(sd.y.div(5))).negate());
      lit.addAssign(mix(vec3(1.0, 0.25, 0.62), vec3(0.3, 0.85, 1.0), smoothstep(-6, 6, P.x)).mul(signPool.mul(0.22)));
      const gd = P.sub(vec2(S.gate.x, S.gate.z + 1.4));
      lit.addAssign(vec3(0.35, 0.45, 1.0).mul(exp(gd.dot(gd).div(-8)).mul(this.gateGlow.mul(0.45))));
      const gb = P.sub(vec2(S.gate.x, S.gate.z - 1.3));
      lit.addAssign(vec3(0.2, 0.5, 1.0).mul(exp(gb.dot(gb).div(-6)).mul(this.backGlow.mul(0.32))));
      const albedo = float(0.07).add(tv.mul(0.035)).add(grain.mul(0.03)).mul(seam.mul(0.55).add(0.45)).mul(float(1).sub(wet.mul(0.55)));
      const sheen = vec3(0.5, 0.6, 1.0).mul(ringLight.mul(wet).mul(0.01));
      return lit.mul(albedo).mul(5).add(mirror.mul(reflect)).add(sheen);
    })();
    const geo = new THREE.PlaneGeometry(340, 340);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, -20);
    this.mesh = new THREE.Mesh(geo, m);
    this.mesh.layers.set(LAYER.plaza);
    // the eye sees the floor in every layer it draws (the floor itself is never mirrored)
    this.mesh.layers.enable(LAYER.tunnel);
    this.keep.push(geo, m);
  }

  /** what the mirror shows: the plaza and Lyra; in the tunnel the tunnel too (its air is otherwise
   *  the eye's alone) */
  mirrorLayers(camera: THREE.Camera, inTunnel: boolean) {
    const vc = this.refl.reflector.getVirtualCamera(camera);
    vc.layers.disableAll();
    vc.layers.enable(LAYER.lyra);
    vc.layers.enable(LAYER.plaza);
    if (inTunnel) vc.layers.enable(LAYER.tunnel);
  }

  update(now: number) {
    this.time.value = now;
  }

  dispose() {
    this.keep.forEach((k) => k.dispose());
    this.refl.dispose();
  }
}
