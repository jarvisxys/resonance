import * as THREE from "three/webgpu";
import { Discard, Fn, If, atan, cameraPosition, exp, float, mix, normalWorld, positionLocal, positionWorld, smoothstep, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { noiseTexture } from "../portal/fx/noise";
import { Sparks } from "../portal/fx/sparks";
import { Vortex } from "../portal/fx/vortex";
import { LAYER, SOCIAL } from "./config";
import { horizon, horizonEdge, horizonFleck } from "./horizon";
import { Z_EXIT } from "./tunnel";

/** how strongly the horizon's glints play over the front (the open throat); 0: none */
const FRONT_SHEEN = 0.55;

// The way home: the same living portal as Broadcast Spire's (portal/fx/vortex.ts), smaller, set in
// a free-standing ring at the back of the plaza: dark segmented metal, its inner lip lit by the
// vortex, a line of small lights round its outside, standing on a low dais with a neon edge. Arcs
// crawl round the lip now and then, throwing sparks. Facing +z (the plaza); behind it lies the
// tunnel she arrives by (tunnel.ts). It opens toward the plaza only: from behind, the ring holds
// the back of its event horizon, a flat sheet of shimmering energy (horizon.ts), no throat.

export class Gate {
  readonly group = new THREE.Group();
  readonly vortex: Vortex;
  readonly sparks = new Sparks();
  readonly time = uniform(0);
  /** 1 while the tunnel is drawn: the dais's back half (which reaches into it) is not */
  readonly tunnelOn = uniform(0);
  /** the back of the horizon (hidden while she flies the tunnel: she sees out through it then) */
  readonly back: THREE.Mesh;
  private keep: { dispose(): void }[] = [];
  private nextArc = 1;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

  /** lite (the low tier): the horizon without its caustic web, no sheen over the front */
  constructor(layers: number, lite = false) {
    const G = SOCIAL.gate;
    const R = G.r;
    this.vortex = new Vortex(layers, R);
    this.vortex.frame.position.set(G.x, G.y, G.z);
    this.vortex.frame.rotation.set(0, 0, 0);
    this.vortex.open.value = 1;
    this.group.add(this.vortex.frame);

    const N = texture(noiseTexture());
    const t = this.time;

    // ------------------------------------------------------------------ the ring
    const tube = 0.24;
    const ringGeo = new THREE.TorusGeometry(R + tube * 0.75, tube, 28, 160);
    const rm = new THREE.MeshBasicNodeMaterial();
    rm.colorNode = Fn(() => {
      const L = positionLocal;
      const a = atan(L.y, L.x);
      const rr = vec2(L.x, L.y).length();
      // inner lip (toward the vortex) lit by it; the face toward the plaza catches a little neon
      const inner = smoothstep(R + tube * 0.75, R + tube * 0.1, rr);
      const front = normalWorld.z.max(0);
      // panels: grooves every 15 degrees, a finer seam between
      const seg = a.mul(24 / Math.PI).fract().sub(0.5).abs();
      const groove = smoothstep(0.03, 0.06, seg);
      const brushed = N.sample(vec2(a.mul(3), L.z.mul(0.8))).g.mul(0.012);
      const metal = vec3(0.02, 0.018, 0.03).add(brushed).mul(groove.mul(0.5).add(0.5));
      // (the vortex lights it from the plaza's side: from the tunnel's the ring is dark metal)
      const lipSide = smoothstep(-0.2, 0.5, normalWorld.z);
      const lip = vec3(0.35, 0.55, 1.25).mul(inner.mul(inner).mul(1.6).mul(lipSide)).mul(N.sample(vec2(a.mul(2).add(t.mul(0.3)), t.mul(0.05))).r.mul(0.6).add(0.6));
      // small lights round its outside, a chase running round
      const outer = smoothstep(R + tube * 1.3, R + tube * 1.7, rr);
      const dots = smoothstep(0.32, 0.12, a.mul(36 / Math.PI).fract().sub(0.5).abs());
      const chase = a.div(Math.PI * 2).sub(t.mul(0.12)).fract().pow(6);
      const lights = mix(vec3(0.25, 0.45, 0.9), vec3(1.0, 0.3, 0.8), chase).mul(dots.mul(outer).mul(chase.mul(1.8).add(0.18)));
      return metal.add(lip).add(lights).add(vec3(0.03, 0.02, 0.06).mul(front));
    })();
    const ring = new THREE.Mesh(ringGeo, rm);
    ring.position.set(G.x, G.y, G.z);
    this.group.add(ring);
    this.keep.push(ringGeo, rm);

    // the dais: dark plates (radial seams, a ring of them round the middle), its edge a run of
    // light segments with small gaps, the vortex's light pooled on it
    const daisTop = 0.22;
    const daisGeo = new THREE.CylinderGeometry(R + 1.3, R + 1.55, daisTop, 96, 1);
    daisGeo.translate(0, daisTop / 2, 0);
    const dm = new THREE.MeshBasicNodeMaterial();
    dm.colorNode = Fn(() => {
      // its back half reaches past the tunnel's end wall: seen from inside the tunnel, it is not there
      If(this.tunnelOn.greaterThan(0.5).and(cameraPosition.z.lessThan(Z_EXIT)).and(positionWorld.z.lessThan(Z_EXIT)), () => {
        Discard();
      });
      const L = positionLocal;
      const rr = vec2(L.x, L.z).length();
      const a = atan(L.z, L.x);
      const top = smoothstep(daisTop - 0.02, daisTop, L.y);
      // metres to the nearest radial seam (24 plates round)
      const seamR = smoothstep(0.006, 0.02, float(0.5).sub(a.mul(12 / Math.PI).fract().sub(0.5).abs()).mul(rr).mul(Math.PI / 12));
      const seamC = smoothstep(0.006, 0.02, rr.sub(R + 0.35).abs());
      const plate = vec3(0.02, 0.018, 0.03).mul(seamR.mul(seamC).mul(0.45).add(0.55));
      const seg = smoothstep(0.47, 0.42, a.mul(40 / Math.PI).fract().sub(0.5).abs());
      const edge = exp(rr.sub(R + 1.22).abs().div(0.025).negate()).mul(top).mul(seg.mul(0.85).add(0.15));
      const glow = exp(rr.div(-1.8)).mul(top).mul(0.05);
      return plate.add(vec3(0.35, 0.5, 1.2).mul(edge.mul(0.85).add(glow)));
    })();
    const dais = new THREE.Mesh(daisGeo, dm);
    dais.position.set(G.x, 0, G.z);
    this.group.add(dais);
    this.keep.push(daisGeo, dm);

    // two feet cradling the ring: each along a radius of it, from the dais up into its tube
    const footA = 0.52; // from straight down
    const ringIn = R + tube * 1.75 - 0.1; // where a foot's top sits, inside the tube
    const topY = G.y - Math.cos(footA) * ringIn;
    const run = (topY - daisTop) / Math.cos(footA); // from the dais up to there
    const footLen = run + 0.04;
    const baseX = Math.sin(footA) * (ringIn + run);
    const footGeo = new THREE.BoxGeometry(0.3, footLen, 0.46);
    footGeo.translate(0, footLen / 2, 0);
    const sm = new THREE.MeshBasicNodeMaterial();
    sm.colorNode = vec3(0.016, 0.014, 0.024).add(vec3(0.3, 0.5, 1.2).mul(exp(positionLocal.x.abs().sub(0.15).abs().div(-0.008)).mul(0.35)));
    for (const s of [-1, 1]) {
      const foot = new THREE.Mesh(footGeo, sm);
      foot.position.set(G.x + s * baseX, daisTop - 0.02, G.z);
      foot.rotation.z = s * footA; // its top toward the ring's centre
      this.group.add(foot);
    }
    this.keep.push(footGeo, sm);

    // the back of the horizon: a flat sheet of energy filling the ring, seen only from behind
    const backGeo = new THREE.CircleGeometry(R + 0.1, 160);
    backGeo.rotateY(Math.PI); // facing -z
    const bm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const sheet = Fn(() => {
      const h = horizon(positionWorld.x.sub(G.x), positionWorld.y.sub(G.y), R, t, { web: !lite });
      return vec4(h.light.add(horizonEdge().mul(h.edge.mul(0.6))), h.inside.max(h.edge.mul(0.6)).min(1));
    })();
    bm.colorNode = sheet.xyz;
    bm.opacityNode = sheet.w;
    this.back = new THREE.Mesh(backGeo, bm);
    this.back.position.set(G.x, G.y, G.z - 0.04);
    this.back.renderOrder = 4;
    this.group.add(this.back);
    this.keep.push(backGeo, bm);

    // and over the front, the same surface's glints, faint over the open throat (light only)
    if (FRONT_SHEEN > 0 && !lite) {
      const frontGeo = new THREE.CircleGeometry(R + 0.05, 160);
      const fm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      fm.colorNode = Fn(() => {
        const h = horizon(positionWorld.x.sub(G.x), positionWorld.y.sub(G.y), R, t, { core: 0.6 });
        return horizonFleck().mul(h.flecks.mul(h.core.mul(0.7).add(0.3)).mul(h.inside).mul(FRONT_SHEEN));
      })();
      const front = new THREE.Mesh(frontGeo, fm);
      front.position.set(G.x, G.y, G.z + 0.03);
      front.renderOrder = 5;
      this.group.add(front);
      this.keep.push(frontGeo, fm);
    }

    this.group.add(this.sparks.mesh);
    this.group.traverse((o) => o.layers.set(LAYER.plaza));
  }

  /** where she goes through (frame x, y), how hard: the ring of ripples on its face */
  through(x: number, y: number, power = 1) {
    const G = SOCIAL.gate;
    this.vortex.hit.value.set(x - G.x, y - G.y, power);
    this.vortex.hitAge.value = 0;
  }

  update(now: number, dt: number, still: boolean) {
    this.time.value = now;
    this.vortex.update(now);
    this.vortex.hitAge.value += dt;
    this.sparks.update(now);
    // an arc crawling round the lip now and then, spitting sparks
    this.nextArc -= dt;
    if (this.nextArc <= 0 && !still) {
      this.nextArc = 0.8 + Math.random() * 2.6;
      const G = SOCIAL.gate;
      const a = Math.random() * Math.PI * 2;
      const r = G.r + 0.05;
      const n = 6 + Math.floor(Math.random() * 8);
      for (let i = 0; i < n; i++) {
        const aa = a + (Math.random() - 0.5) * 0.25;
        const o = this.tmp.set(G.x + Math.cos(aa) * r, G.y + Math.sin(aa) * r, G.z + 0.15);
        const v = this.tmp2
          .set(Math.cos(aa) * -0.6 + (Math.random() - 0.5), Math.sin(aa) * -0.6 + Math.random() * 0.8, 0.6 + Math.random() * 1.4)
          .multiplyScalar(1.4 + Math.random() * 2.2);
        this.sparks.spawn(o, v, { kind: "electric", life: 0.35 + Math.random() * 0.5, size: 0.008 + Math.random() * 0.008, drag: 1.5, floor: 0.02 });
      }
    }
  }

  dispose() {
    this.keep.forEach((k) => k.dispose());
    this.vortex.dispose();
  }
}
