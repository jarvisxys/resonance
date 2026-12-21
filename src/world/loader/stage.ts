import * as THREE from "three/webgpu";

// The loader's own little world. It is a separate THREE.Scene, drawn by Effects
// instead of the city until the handover, so none of the city's fog, sky or lights
// leak in, and the city can load (and compile) untouched underneath.

export const loaderStage = {
  scene: new THREE.Scene(),
  camera: new THREE.PerspectiveCamera(34, 1, 0.05, 40),
};
loaderStage.scene.background = new THREE.Color("#020203");

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const clamp01 = (x: number) => clamp(x, 0, 1);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Frame-rate independent approach: move `rate` of the way per second (exponential). */
export const damp = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));

/** Per-frame writes to three.js objects built in useMemo (kept out of React's sight). */
export const put = <T extends object>(target: T | null | undefined, props: Partial<T>) => {
  if (target) Object.assign(target, props);
};

/**
 * A dark-room environment for reflections: black, with soft blobs where the scene's
 * practical lights are, so metal and gloss pick up believable highlights.
 * Blobs: [u 0..1 around, v 0..1 top to bottom, radius px, colour, strength].
 */
export function darkEnv(blobs: [number, number, number, string, number][]) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#0b0b10");
  g.addColorStop(0.5, "#060608");
  g.addColorStop(1, "#030304");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  ctx.globalCompositeOperation = "lighter";
  for (const [u, v, r, col, a] of blobs) {
    const rg = ctx.createRadialGradient(u * 512, v * 256, 0, u * 512, v * 256, r);
    rg.addColorStop(0, col);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = a;
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, 512, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** World point of a node, or of an offset in its frame. */
export const worldOf = (o: THREE.Object3D, out: THREE.Vector3, local?: THREE.Vector3) => {
  o.updateWorldMatrix(true, false);
  return local ? out.copy(local).applyMatrix4(o.matrixWorld) : out.setFromMatrixPosition(o.matrixWorld);
};

// Dev-only handle for automated checks.
if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
  Object.assign(window, { __loaderStage: loaderStage });
}
