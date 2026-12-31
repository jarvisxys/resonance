import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, exp, float, fract, mix, modelViewMatrix, positionGeometry, smoothstep, uniform, uv, varying, vec2, vec3, vec4 } from "three/tsl";
import { billboard, puff, quadGeometry, soft } from "../portal/fx/clouds";
import { LAYER, SOCIAL } from "./config";
import type { Spill } from "./floor";

// The air of the social world (eye only: none of it is in the floor's mirror, layer.tunnel):
//   Mist     low banks drifting slowly across the plaza, thin, lit by whatever neon is near them
//            (each display's light as it wakes, the sign, the portal)
//   Drizzle  fine rain round the camera, streaks catching the light as they fall
//   Motes    sparks of each display's colour rising slowly in front of it, more as it wakes

type F = THREE.Node<"float">;
type V = THREE.Node<"vec3">;
const sq = (x: F) => x.mul(x);

/** the neon reaching a point of the air (the displays' pools, the sign, the portal) */
function neonAt(p: V, spills: Spill[], gateGlow: F) {
  let acc: V = vec3(0.012, 0.01, 0.022);
  for (const s of spills) {
    const d2 = sq(p.x.sub(s.x)).add(sq(p.z.sub(s.z))).add(sq(p.y.sub(1.8)).mul(0.3));
    acc = acc.add(vec3(s.color.r, s.color.g, s.color.b).mul(exp(d2.div(-9)).mul(s.level.mul(0.8).add(0.2)).mul(0.5)));
  }
  const S = SOCIAL;
  const ds = sq(p.x.div(9)).add(sq(p.z.sub(S.sign.z - 1).div(4)));
  acc = acc.add(mix(vec3(1.0, 0.25, 0.62), vec3(0.3, 0.85, 1.0), smoothstep(-6, 6, p.x)).mul(exp(ds.negate()).mul(0.3)));
  const dg = sq(p.x.sub(S.gate.x)).add(sq(p.y.sub(S.gate.y))).add(sq(p.z.sub(S.gate.z + 1)));
  return acc.add(vec3(0.35, 0.45, 1.0).mul(exp(dg.div(-14)).mul(gateGlow.mul(0.6))));
}

export class Atmosphere {
  readonly group = new THREE.Group();
  readonly time = uniform(0);
  /** how much it drizzles, 0..1 */
  readonly rain = uniform(1);
  private keep: { dispose(): void }[] = [];

  constructor(spills: Spill[], gateGlow: F, opts: { mist: number; drops: number }) {
    const S = SOCIAL;
    const t = this.time;
    const rnd = Math.random;

    // ------------------------------------------------------------------ mist banks
    {
      const n = opts.mist;
      const at = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2;
        const r = Math.sqrt(rnd()) * 30;
        at.set([Math.sin(a) * r, 0.5 + rnd() * 1.6, Math.cos(a) * r + 2, rnd()], i * 4);
      }
      const geo = quadGeometry();
      geo.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 4));
      geo.instanceCount = n;
      const aAt = attribute("aAt", "vec4");
      // drifting slowly with the air, wrapped round the plaza (a square 70 m across)
      const drift = vec3(t.mul(0.35), 0, t.mul(0.12));
      const wrapped = fract(aAt.xz.add(drift.xz).add(35).div(70)).mul(70).sub(35);
      const p = vec3(wrapped.x, aAt.y.add(t.mul(0.2).add(aAt.w.mul(9)).sin().mul(0.15)), wrapped.y.add(2));
      const size = mix(float(S.mist.size[0]), float(S.mist.size[1]), aAt.w);
      const { clip, viewZ } = billboard(p, size);
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
      m.vertexNode = clip;
      const seed = varying(aAt.w);
      const lit = varying(neonAt(p, spills, gateGlow));
      // thin away at the edge of the plaza and right by the camera
      const edge = varying(float(1).sub(smoothstep(26, 36, p.xz.sub(vec2(0, 2)).length())));
      const near = smoothstep(1.5, 5, viewZ.negate());
      const op = puff(seed, t, seed.mul(6.3).add(t.mul(0.02)));
      m.colorNode = lit.mul(1.6);
      m.opacityNode = op.mul(0.16).mul(edge).mul(near).mul(soft(viewZ, 1.6));
      const mesh = new THREE.Mesh(geo, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.keep.push(geo, m);
    }

    // ------------------------------------------------------------------ drizzle
    {
      const n = opts.drops;
      const at = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) at.set([rnd(), rnd(), rnd(), rnd()], i * 4);
      const geo = quadGeometry();
      geo.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 4));
      geo.instanceCount = n;
      const aAt = attribute("aAt", "vec4");
      const box = S.rain.reach * 2;
      const H = 12;
      const fall = 7.5;
      const wind = vec3(0.9, 0, 0.35);
      // falling through a box that rides with the camera (each drop wraps round it)
      const y = fract(aAt.y.sub(t.mul(fall / H))).mul(H);
      const base = vec3(aAt.x.mul(box), y, aAt.z.mul(box)).add(wind.mul(y.div(fall)));
      const rel = fract(base.xz.sub(cameraPosition.xz).div(box).add(0.5)).sub(0.5).mul(box);
      const p = vec3(cameraPosition.x.add(rel.x), y, cameraPosition.z.add(rel.y));
      // a streak along its fall, as long as it travels in a 60th of a second (a little more)
      const vel = vec3(wind.x, -fall, wind.z);
      const a = cameraViewMatrix.mul(vec4(p, 1)).xyz;
      const b = cameraViewMatrix.mul(vec4(p.add(vel.mul(0.03)), 1)).xyz;
      const dir = b.xy.sub(a.xy);
      const len = dir.length().max(1e-4);
      const side = vec2(dir.y.negate(), dir.x).div(len);
      const corner = positionGeometry.xy;
      const pv = a.add(vec3(dir.mul(corner.y.mul(0.5)).add(side.mul(corner.x.mul(0.006))), 0));
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      m.vertexNode = cameraProjectionMatrix.mul(vec4(pv, 1));
      const lit = varying(neonAt(p, spills, gateGlow));
      const q = uv().sub(0.5).mul(2);
      const shape = float(1).sub(q.x.abs()).mul(float(1).sub(q.y.mul(q.y)));
      const dist = varying(a.z.negate());
      const fade = smoothstep(0.4, 1.5, dist).mul(float(1).sub(smoothstep(S.rain.reach * 0.6, S.rain.reach, dist)));
      m.colorNode = lit.mul(2.2).add(vec3(0.05, 0.06, 0.09)).mul(shape).mul(fade).mul(this.rain).mul(0.5);
      const mesh = new THREE.Mesh(geo, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.keep.push(geo, m);
    }

    // ------------------------------------------------------------------ motes
    {
      const per = 26;
      const n = spills.length * per;
      const at = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) at.set([Math.floor(i / per), rnd(), rnd(), rnd()], i * 4);
      const geo = quadGeometry();
      geo.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 4));
      geo.instanceCount = n;
      const aAt = attribute("aAt", "vec4");
      // per display: where (its pool), its colour and how awake (uniform arrays would need a loop;
      // six selects are cheap)
      let cx: F = float(0);
      let cz: F = float(0);
      let tx: F = float(0);
      let tz: F = float(0);
      let col: V = vec3(0);
      let lvl: F = float(0);
      spills.forEach((s, k) => {
        const on = aAt.x.sub(k).abs().lessThan(0.5);
        cx = on.select(float(s.x), cx);
        cz = on.select(float(s.z), cz);
        tx = on.select(float(s.tx), tx);
        tz = on.select(float(s.tz), tz);
        col = on.select(vec3(s.color.r, s.color.g, s.color.b), col);
        lvl = on.select(s.level, lvl);
      });
      // rising in a slab of air in front of the glass, wrapping from 3.6 m back to the floor
      const life = fract(aAt.z.add(t.mul(aAt.w.mul(0.05).add(0.04))));
      const across = aAt.y.sub(0.5).mul(2.4);
      const out = aAt.w.mul(1.1).sub(0.5);
      const p = vec3(cx.add(tz.mul(across)).add(tx.mul(out)), life.mul(3.6).add(0.1), cz.sub(tx.mul(across)).add(tz.mul(out)));
      const pv = modelViewMatrix.mul(vec4(p.add(vec3(t.mul(0.7).add(aAt.y.mul(30)).sin().mul(0.08), 0, t.mul(0.6).add(aAt.w.mul(20)).cos().mul(0.08))), 1)).xyz;
      const size = aAt.w.mul(0.018).add(0.01);
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      m.vertexNode = cameraProjectionMatrix.mul(vec4(pv.xy.add(positionGeometry.xy.mul(size)), pv.z, 1));
      const q = uv().sub(0.5).mul(2);
      const dot = exp(q.dot(q).mul(-4));
      const twinkle = t.mul(aAt.y.mul(4).add(2)).add(aAt.z.mul(40)).sin().mul(0.4).add(0.6);
      const fade = smoothstep(0, 0.15, life).mul(float(1).sub(smoothstep(0.7, 1, life)));
      m.colorNode = varying(col.mul(lvl.mul(2.4).add(0.15)).mul(twinkle).mul(fade)).mul(dot);
      const mesh = new THREE.Mesh(geo, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.keep.push(geo, m);
    }

    this.group.traverse((o) => o.layers.set(LAYER.tunnel));
  }

  update(now: number) {
    this.time.value = now;
  }

  dispose() {
    this.keep.forEach((k) => k.dispose());
  }
}
