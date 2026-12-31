import * as THREE from "three/webgpu";

// A tileable 3D noise for the storm's clouds, the kind real-time cloud renderers use:
//   r  Perlin-Worley: soft Perlin structure swollen into round billows by a Worley fbm (the body)
//   g  a Worley fbm, finer (the small billows that eat into its edges)
// Built on the CPU a few slices a frame (about half a second of work in all), so it never stalls a
// frame; same every time (fixed seeds), wraps in all three directions.

export const NOISE3D = {
  /** voxels along each side */
  size: 64,
  /** cells across one tile: the Perlin octaves start at `perlin`, the body's Worley octaves at
   *  `body`, the detail's at `detail` */
  perlin: 4,
  body: [4, 8, 16],
  detail: [8, 16, 24],
  /** what the raw values span (1st..99th percentile, measured): stretched to 0..1 */
  rangeR: [0.43, 0.89],
  rangeG: [0.21, 0.75],
};

const N = NOISE3D.size;

function hash(x: number, y: number, z: number, s: number) {
  let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^ Math.imul(z | 0, 0xcb1ab31f) ^ Math.imul(s | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return (h ^ (h >>> 15)) >>> 0;
}

/** a Worley layer of `f` cells per tile: one feature point per cell */
function points(f: number, s: number) {
  const p = new Float32Array(f * f * f * 3);
  for (let z = 0; z < f; z++)
    for (let y = 0; y < f; y++)
      for (let x = 0; x < f; x++) {
        const h = hash(x, y, z, s);
        const i = ((z * f + y) * f + x) * 3;
        p[i] = x + (h & 1023) / 1024;
        p[i + 1] = y + ((h >>> 10) & 1023) / 1024;
        p[i + 2] = z + ((h >>> 20) & 1023) / 1024;
      }
  return p;
}

/** 1 at a feature point, falling to 0 a cell away (inverted F1), wrapping every `f` cells */
function worley(px: number, py: number, pz: number, f: number, P: Float32Array) {
  const cx = Math.floor(px);
  const cy = Math.floor(py);
  const cz = Math.floor(pz);
  let best = 9;
  for (let dz = -1; dz <= 1; dz++) {
    const z = cz + dz;
    const wz = ((z % f) + f) % f;
    const oz = z - wz;
    for (let dy = -1; dy <= 1; dy++) {
      const y = cy + dy;
      const wy = ((y % f) + f) % f;
      const oy = y - wy;
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx;
        const wx = ((x % f) + f) % f;
        const i = ((wz * f + wy) * f + wx) * 3;
        const ex = P[i] + x - wx - px;
        const ey = P[i + 1] + oy - py;
        const ez = P[i + 2] + oz - pz;
        const d = ex * ex + ey * ey + ez * ez;
        if (d < best) best = d;
      }
    }
  }
  return 1 - Math.min(1, Math.sqrt(best));
}

const GRAD = [1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1];
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** gradient noise wrapping every `f` cells, about -1..1 */
function perlin(x: number, y: number, z: number, f: number, s: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fade(fx);
  const v = fade(fy);
  const w = fade(fz);
  let acc = 0;
  for (let k = 0; k < 8; k++) {
    const ox = k & 1;
    const oy = (k >> 1) & 1;
    const oz = (k >> 2) & 1;
    const g = (hash((((ix + ox) % f) + f) % f, (((iy + oy) % f) + f) % f, (((iz + oz) % f) + f) % f, s) % 12) * 3;
    const d = GRAD[g] * (fx - ox) + GRAD[g + 1] * (fy - oy) + GRAD[g + 2] * (fz - oz);
    acc += d * (ox ? u : 1 - u) * (oy ? v : 1 - v) * (oz ? w : 1 - w);
  }
  return acc;
}

let tex: THREE.Data3DTexture | null = null;
let slice = 0;
let layers: { body: Float32Array[]; detail: Float32Array[] } | null = null;

/** the texture (empty until `buildCloudNoise` has finished it) */
export function cloudNoise() {
  if (!tex) {
    tex = new THREE.Data3DTexture(new Uint8Array(N * N * N * 4), N, N, N);
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
  }
  return tex;
}

/** builds slices for up to `ms` milliseconds; true once the texture is complete */
export function buildCloudNoise(ms: number) {
  const t = cloudNoise();
  if (slice >= N) return true;
  layers ??= {
    body: NOISE3D.body.map((f, i) => points(f, 11 + i)),
    detail: NOISE3D.detail.map((f, i) => points(f, 31 + i)),
  };
  const { body, detail } = layers;
  const data = t.image.data as Uint8Array;
  const [r0, r1] = NOISE3D.rangeR;
  const [g0, g1] = NOISE3D.rangeG;
  const B = NOISE3D.body;
  const Dt = NOISE3D.detail;
  const start = performance.now();
  while (slice < N && performance.now() - start < ms) {
    const z = slice++;
    const w = (z + 0.5) / N;
    for (let y = 0; y < N; y++) {
      const v = (y + 0.5) / N;
      for (let x = 0; x < N; x++) {
        const u = (x + 0.5) / N;
        let pn = 0;
        let a = 1;
        let n = 0;
        for (let o = 0; o < 4; o++) {
          const f = NOISE3D.perlin << o;
          pn += perlin(u * f, v * f, w * f, f, 5 + o) * a;
          n += a;
          a *= 0.5;
        }
        pn = Math.min(1, Math.max(0, (pn / n) * 0.9 + 0.5));
        const wf = 0.625 * worley(u * B[0], v * B[0], w * B[0], B[0], body[0]) + 0.25 * worley(u * B[1], v * B[1], w * B[1], B[1], body[1]) + 0.125 * worley(u * B[2], v * B[2], w * B[2], B[2], body[2]);
        const pw = Math.min(1, Math.max(0, (pn - (wf - 1)) / (2 - wf)));
        const df = 0.625 * worley(u * Dt[0], v * Dt[0], w * Dt[0], Dt[0], detail[0]) + 0.25 * worley(u * Dt[1], v * Dt[1], w * Dt[1], Dt[1], detail[1]) + 0.125 * worley(u * Dt[2], v * Dt[2], w * Dt[2], Dt[2], detail[2]);
        const i = ((z * N + y) * N + x) * 4;
        data[i] = Math.round(Math.min(1, Math.max(0, (pw - r0) / (r1 - r0))) * 255);
        data[i + 1] = Math.round(Math.min(1, Math.max(0, (df - g0) / (g1 - g0))) * 255);
        data[i + 3] = 255;
      }
    }
  }
  if (slice >= N) {
    layers = null;
    t.needsUpdate = true;
    return true;
  }
  return false;
}
