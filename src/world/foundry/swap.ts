import * as THREE from "three/webgpu";
import { abs, exp, float, floor, fract, mix, smoothstep, texture, uniform, uv } from "three/tsl";
import type { Node } from "three/webgpu";

type UV = Node<"vec2">;
import type { ProjectMedia } from "./media";

// A screen's change from project to project: it keeps showing `shown` and wipes across to
// `target` when the current project changes (rows break up the wipe's edge, a seam rides it).

export class Swap {
  readonly fromTex = texture(new THREE.Texture());
  readonly toTex = texture(new THREE.Texture());
  private uK = uniform(0);
  private uBand = uniform(0);
  shown = 0;
  target = 0;
  private k = 0;

  constructor(private dur: number) {}

  get busy() {
    return this.k > 0;
  }

  /** pick: which of a project's textures this screen shows (default: what it is showing now) */
  step(current: number, media: ProjectMedia[], dt: number, pick: (m: ProjectMedia) => THREE.Texture = (m) => m.tex) {
    if (current !== this.target && this.k === 0) {
      this.target = current;
      this.k = 1e-4;
    }
    if (this.k > 0) {
      this.k += dt / this.dur;
      if (this.k >= 1) {
        this.shown = this.target;
        this.k = 0;
      }
    }
    this.fromTex.value = pick(media[this.shown]);
    this.toTex.value = pick(media[this.target]);
    this.uK.value = this.k;
    this.uBand.value = this.k > 0 ? 1 : 0;
  }

  /** how far the wipe has come at uv p: 0 = the old project, 1 = the new (rows break up its edge) */
  private edge(p: UV) {
    const row = fract(floor(p.y.mul(28)).mul(12.9898).sin().mul(43758.5453));
    return this.uK.mul(1.3).sub(0.15).add(row.sub(0.5).mul(0.04));
  }

  mask(p: UV = uv()) {
    const edge = this.edge(p);
    return float(1).sub(smoothstep(edge.sub(0.012), edge.add(0.012), p.x));
  }

  /** the picture at uv p with the wipe applied, and the seam's glow 0..1 */
  picture(p: UV = uv()) {
    const m = this.mask(p);
    const pic = mix(this.fromTex.sample(p).rgb, this.toTex.sample(p).rgb, m);
    const band = exp(abs(p.x.sub(this.edge(p))).mul(-55)).mul(this.uBand);
    return { pic, band, m };
  }

  /** the wipe's seam is on screen (0/1) and how far along it is */
  get bandNode() {
    return this.uBand;
  }
}
