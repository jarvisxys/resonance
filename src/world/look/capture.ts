import * as THREE from "three/webgpu";

// Dev tool: what the city looks like from one spot, all round, in linear light. Crafted metal mirrors its
// real surroundings that way (assembly/hand: D:\RESONANCE_assets\blender\scripts\hand\web_mirror.mjs takes
// the picture and packs it). Six square views, each looking along one axis, rows from the top; loaded only
// in dev, by whoever offers it on `window`.

const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

const toBase64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

/** the views along +x, -x, +y, -y, +z, -z (world) from `at`, as base64 half floats (RGBA) */
export async function captureAround(gl: THREE.WebGPURenderer, scene: THREE.Scene, at: THREE.Vector3, size = 512) {
  const rt = new THREE.RenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: true });
  const cam = new THREE.PerspectiveCamera(90, 1, 0.5, 2600);
  cam.position.copy(at);
  const old = { target: gl.getRenderTarget(), mrt: gl.getMRT(), tone: gl.toneMapping };
  const out: string[] = [];
  for (const [x, y, z] of AXES) {
    cam.up.set(0, y ? 0 : 1, y ? 1 : 0);
    cam.lookAt(at.x + x, at.y + y, at.z + z);
    cam.updateMatrixWorld(true);
    gl.toneMapping = THREE.NoToneMapping;
    gl.setMRT(null);
    gl.setRenderTarget(rt);
    gl.render(scene, cam);
    gl.setRenderTarget(old.target);
    gl.setMRT(old.mrt);
    gl.toneMapping = old.tone;
    const px = await gl.readRenderTargetPixelsAsync(rt, 0, 0, size, size);
    out.push(toBase64(new Uint8Array(px.buffer, px.byteOffset, px.byteLength)));
  }
  rt.dispose();
  return out;
}
