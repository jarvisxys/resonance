import * as THREE from "three/webgpu";
import { texture, uniform } from "three/tsl";
import { FOUNDRY } from "./config";

// Passing through the big screen: it has no collider, so Lyra drives straight through it, and
// while she is inside it the picture draws her outline where she is. Her silhouette is rendered
// into a small mask, seen straight on from the screen's front (orthographic), only on the frames
// she is within reach of the screen's plane; monitor.ts turns the mask's edge into the glowing
// line on both faces. Nothing shows the rest of the time.

export class PassMask {
  readonly rt: THREE.RenderTarget;
  /** the mask (her silhouette in alpha) */
  readonly tex = texture(new THREE.Texture());
  /** 0..1: how far she is inside the screen's plane */
  readonly strength = uniform(0);
  /** the mask's centre in each face's own frame (front, back), m */
  readonly centres = [uniform(new THREE.Vector2()), uniform(new THREE.Vector2())];
  private cam: THREE.OrthographicCamera;
  private prevClear = new THREE.Color();
  private p = new THREE.Vector3();
  private up = new THREE.Vector3();
  private local = new THREE.Vector3();
  private normal = new THREE.Vector3();
  private screenUp = new THREE.Vector3();

  /** screen: the screen's frame (local z out of the front face); front: world -> front face */
  constructor(
    private screen: THREE.Matrix4,
    private front: THREE.Matrix4,
  ) {
    const P = FOUNDRY.screen.pass;
    this.rt = new THREE.RenderTarget(P.res, P.res, { depthBuffer: true });
    this.rt.texture.minFilter = this.rt.texture.magFilter = THREE.LinearFilter;
    this.tex.value = this.rt.texture;
    const h = P.size / 2;
    this.cam = new THREE.OrthographicCamera(-h, h, h, -h, 0.05, 2 * P.reach + 4);
    this.normal.setFromMatrixColumn(screen, 2).normalize();
    this.screenUp.setFromMatrixColumn(screen, 1).normalize();
  }

  /** lyra: her root (null when she is not about); call before the frame renders */
  update(dt: number, renderer: THREE.WebGPURenderer, lyra: THREE.Object3D | null) {
    const S = FOUNDRY.screen;
    const P = S.pass;
    let target = 0;
    if (lyra) {
      // her middle: up from her origin (axle height) along her own up
      this.up.setFromMatrixColumn(lyra.matrixWorld, 1).normalize();
      this.p.setFromMatrixPosition(lyra.matrixWorld).addScaledVector(this.up, P.lift);
      this.local.copy(this.p).applyMatrix4(this.front);
      const dz = Math.abs(this.local.z + S.depth / 2);
      const inX = Math.abs(this.local.x) < S.w / 2 + P.size / 2;
      if (inX && this.local.y < S.lift + S.h) target = 1 - THREE.MathUtils.smoothstep(dz, P.inside, P.reach);
      // the centre in each face's frame (the back face's x runs the other way)
      this.centres[0].value.set(this.local.x, this.local.y);
      this.centres[1].value.set(-this.local.x, this.local.y);
    }
    // quick in, a short fade out, so the line lingers a moment as she leaves
    const k = Math.min(1, dt * (target > this.strength.value ? 18 : 6));
    this.strength.value += (target - this.strength.value) * k;
    if (this.strength.value < 0.002) this.strength.value = 0;
    if (!lyra || this.strength.value === 0) return;

    // her silhouette, straight on from in front of the screen
    this.cam.position.copy(this.p).addScaledVector(this.normal, P.reach + 2);
    this.cam.up.copy(this.screenUp);
    this.cam.lookAt(this.p);
    this.cam.updateMatrixWorld();
    const prev = renderer.getRenderTarget();
    renderer.getClearColor(this.prevClear);
    const prevAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(lyra, this.cam);
    renderer.setRenderTarget(prev);
    renderer.setClearColor(this.prevClear, prevAlpha);
  }

  dispose() {
    this.rt.dispose();
  }
}
