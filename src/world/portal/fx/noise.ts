import * as THREE from "three/webgpu";

// A tileable noise texture for the summon's shaders, made once: looking noise up is far cheaper than
// computing it per pixel (the portal's tunnel and every cloud puff sample it many times).
//   r  soft fractal noise, big shapes
//   g  the same, another seed, finer
//   b  fine detail
//   a  ridged noise: thin bright threads (the tunnel's filaments)
// Value noise on a periodic lattice, summed over octaves, so it repeats seamlessly in u and v.

const SIZE = 256;
let tex: THREE.DataTexture | null = null;

function lattice(n: number, seed: number) {
  const g = new Float32Array(n * n);
  let s = seed >>> 0;
  for (let i = 0; i < g.length; i++) {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    g[i] = ((s ^ (s >>> 13)) >>> 0) / 4294967296;
  }
  return g;
}

function fbm(x: number, y: number, base: number, octaves: number, seed: number, cache: Map<string, Float32Array>) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const p = base << o;
    const key = `${p}:${seed + o}`;
    let g = cache.get(key);
    if (!g) cache.set(key, (g = lattice(p, seed * 131 + o * 977)));
    const fx = (x / SIZE) * p;
    const fy = (y / SIZE) * p;
    const xi = Math.floor(fx);
    const yi = Math.floor(fy);
    const u = fx - xi;
    const v = fy - yi;
    const su = u * u * (3 - 2 * u);
    const sv = v * v * (3 - 2 * v);
    const x0 = xi % p;
    const x1 = (xi + 1) % p;
    const y0 = (yi % p) * p;
    const y1 = ((yi + 1) % p) * p;
    const a = g[y0 + x0] + (g[y0 + x1] - g[y0 + x0]) * su;
    const b = g[y1 + x0] + (g[y1 + x1] - g[y1 + x0]) * su;
    sum += (a + (b - a) * sv) * amp;
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

export function noiseTexture() {
  if (tex) return tex;
  const data = new Uint8Array(SIZE * SIZE * 4);
  const cache = new Map<string, Float32Array>();
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const r = fbm(x, y, 4, 5, 1, cache);
      const g = fbm(x, y, 8, 4, 2, cache);
      const b = fbm(x, y, 16, 3, 3, cache);
      const ridge = 1 - Math.abs(fbm(x, y, 4, 4, 4, cache) * 2 - 1);
      // stretch the contrast a little (fbm bunches round the middle)
      const k = (v: number) => Math.max(0, Math.min(255, Math.round(((v - 0.5) * 1.7 + 0.5) * 255)));
      data[i] = k(r);
      data[i + 1] = k(g);
      data[i + 2] = k(b);
      data[i + 3] = Math.round(Math.pow(ridge, 1.5) * 255);
    }
  tex = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
