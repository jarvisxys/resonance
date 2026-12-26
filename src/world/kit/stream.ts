import * as THREE from "three/webgpu";
import type { TextureNode } from "three/webgpu";

// Kit texture streaming, by mip level. Each kit map exists at four sizes: full, half,
// quarter and far (1/8, always loaded); see scripts/kit-far.mjs. A GPU never samples a
// texture finer than the screen needs: at a given distance it reads mip k of the full
// texture, and mip k of the full texture is mip 0 of the 1/2^k copy. So for every
// building the streamer works out, from its measured texel density and the camera's
// distance to its nearest surface, which mip the GPU would read, and loads that copy.
// The picture is the same as with every full texture resident, but only the buildings
// right beside the camera hold full size in video memory (all of them at full size is
// ~4 GB, which a laptop GPU cannot hold).
// One texture is decoded (off the main thread) and uploaded per frame.

export const KIT_STREAM = {
  /**
   * Distance safety factor: a level is used only this much farther out than the maths
   * says. Measured against every full texture resident (1536x864 @1.25): 1.3 softened
   * window lines, 2 a little; at 3 and 4 the difference sat at the run-to-run noise floor
   * (film grain), so 3. Dev: `?kitm=2` to try another.
   */
  margin: Number(typeof window !== "undefined" && new URLSearchParams(window.location.search).get("kitm")) || 3,
  /** area share of a building's surface allowed above its density estimate */
  densityQuantile: 0.995,
  every: 0.15, // s between level checks
  anisotropy: 8,
  /** dev: `?kit=full` loads full textures for everything within 400 m (to compare) */
  forceFull: typeof window !== "undefined" && new URLSearchParams(window.location.search).get("kit") === "full",
  /** dev: `?kit=far` never loads past the far copies (to isolate their cost) */
  forceFar: typeof window !== "undefined" && new URLSearchParams(window.location.search).get("kit") === "far",
};

/** level k: 0 full, 1 half, 2 quarter, 3 far */
export const LEVEL_DIRS = ["", "half/", "quarter/", "far/"];
export const FAR = 3;
export const levelUrl = (url: string, k: number) => url.replace("/textures/kit/", `/textures/kit/${LEVEL_DIRS[k]}`);
export const farUrl = (url: string) => levelUrl(url, FAR);

export function prepTexture(tx: THREE.Texture) {
  tx.colorSpace = THREE.SRGBColorSpace;
  tx.flipY = false; // glTF UV convention
  tx.anisotropy = KIT_STREAM.anisotropy;
  tx.needsUpdate = true;
  return tx;
}

/**
 * UV units per metre of surface, at the given area quantile (the densest parts, such as
 * sign panels, set it). Multiply by a map's pixel size for texels per metre.
 */
export function uvDensity(parts: { geo: THREE.BufferGeometry; local: THREE.Matrix4 }[], quantile: number) {
  const samples: [number, number][] = []; // density, world area
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ua = new THREE.Vector2(), ub = new THREE.Vector2(), uc = new THREE.Vector2();
  for (const { geo, local } of parts) {
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
    if (!pos || !uv) continue;
    const idx = geo.getIndex();
    const n = idx ? idx.count : pos.count;
    for (let t = 0; t + 2 < n; t += 3) {
      const i0 = idx ? idx.getX(t) : t, i1 = idx ? idx.getX(t + 1) : t + 1, i2 = idx ? idx.getX(t + 2) : t + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(local);
      b.fromBufferAttribute(pos, i1).applyMatrix4(local);
      c.fromBufferAttribute(pos, i2).applyMatrix4(local);
      const area = b.sub(a).cross(c.sub(a)).length() / 2;
      if (area < 1e-6) continue;
      ua.fromBufferAttribute(uv, i0);
      ub.fromBufferAttribute(uv, i1).sub(ua);
      uc.fromBufferAttribute(uv, i2).sub(ua);
      const uvArea = Math.abs(ub.x * uc.y - ub.y * uc.x) / 2;
      samples.push([Math.sqrt(uvArea / area), area]);
    }
  }
  if (!samples.length) return 0;
  samples.sort((p, q) => p[0] - q[0]);
  const total = samples.reduce((s, p) => s + p[1], 0);
  let acc = 0;
  for (const [d, w] of samples) {
    acc += w;
    if (acc >= total * quantile) return d;
  }
  return samples[samples.length - 1][0];
}

type Copy = { box: THREE.Box3; inv: THREE.Matrix4 }; // local bounds + world -> local

type KitMap = {
  url: string; // full size
  node: TextureNode;
  far: THREE.Texture;
  texelsPerM: number; // at full size
  shown: number; // level on screen
  held: THREE.Texture | null; // the loaded non-far texture on screen
  pending: number; // level being loaded, -1 none
  gen: number;
};

type Slot = { maps: KitMap[]; copies: Copy[]; dist: number };

type Job = { map: KitMap; level: number; gen: number; slot: Slot };

type Renderer = { initTexture?: (t: THREE.Texture) => void; domElement?: HTMLCanvasElement };

export class KitStreamer {
  private slots: Slot[] = [];
  private queue: Job[] = [];
  private ready: (Job & { tex: THREE.Texture })[] = [];
  private busy = false;
  private wait = 0;
  private dead = true; // until start(): React may mount, clean up and mount again
  private loader = new THREE.ImageBitmapLoader().setOptions({
    imageOrientation: "none",
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  private local = new THREE.Vector3();

  /** dev: levels on screen and work left (window.__kit.stats()) */
  stats() {
    const count = [0, 0, 0, 0];
    let bytes = 0;
    for (const s of this.slots)
      for (const m of s.maps) {
        count[m.shown]++;
        const img = (m.held ?? m.far).image as { width: number; height: number };
        bytes += img.width * img.height * 4 * (4 / 3);
      }
    return {
      full: count[0],
      half: count[1],
      quarter: count[2],
      far: count[3],
      mb: Math.round(bytes / 2 ** 20),
      queued: this.queue.length,
      busy: this.busy,
    };
  }

  /** dev: per type, distance, full texels per metre of its lit map and the levels shown */
  detail() {
    return this.slots
      .map((s) => ({
        url: s.maps[0].url.split("/").pop()!.replace("-lit.webp", ""),
        d: Math.round(s.dist),
        tpm: Math.round(s.maps[0].texelsPerM),
        lv: s.maps.map((m) => m.shown).join(""),
      }))
      .sort((a, b) => a.d - b.d);
  }

  /**
   * One kit type: its three maps (full urls, material nodes, far textures), its UV
   * density, its local bounds and the world matrix of every copy.
   */
  add(
    urls: string[],
    nodes: TextureNode[],
    far: THREE.Texture[],
    uvPerM: number,
    box: THREE.Box3,
    matrices: THREE.Matrix4[],
  ) {
    const maps = urls.map((url, i) => {
      const fullPx = Math.max((far[i].image as { width: number }).width, 1) * 8;
      return { url, node: nodes[i], far: far[i], texelsPerM: uvPerM * fullPx, shown: FAR, held: null, pending: -1, gen: 0 };
    });
    const copies = matrices.map((m) => ({ box, inv: m.clone().invert() }));
    this.slots.push({ maps, copies, dist: Infinity });
  }

  /** Call on mount; dispose() on unmount. Safe to repeat (React dev mounts twice). */
  start() {
    this.dead = false;
    this.wait = 0;
  }

  update(dt: number, camera: THREE.Camera, gl: Renderer) {
    if (this.dead) return;
    // at most one finished texture goes to the GPU and on screen per frame
    const r = this.ready.shift();
    if (r) {
      const m = r.map;
      if (r.gen === m.gen) {
        gl.initTexture?.(r.tex);
        const old = m.held;
        m.held = r.tex;
        m.shown = r.level;
        m.node.value = r.tex;
        m.pending = -1;
        if (old) this.free(old);
      } else this.free(r.tex);
    }

    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = KIT_STREAM.every;
      this.plan(camera, gl);
    }
    this.pump();
  }

  /** the level each map needs now; queue loads, drop back to far at once */
  private plan(camera: THREE.Camera, gl: Renderer) {
    const persp = camera as THREE.PerspectiveCamera;
    const fovY = THREE.MathUtils.degToRad(persp.isPerspectiveCamera ? persp.fov / persp.zoom : 60);
    const hPx = gl.domElement?.height || window.innerHeight * window.devicePixelRatio;
    // texels per pixel at distance d = texelsPerM * d * k
    const k = (2 * Math.tan(fovY / 2)) / hPx;
    const cam = camera.position;

    for (const s of this.slots) {
      let d = Infinity;
      for (const c of s.copies) {
        this.local.copy(cam).applyMatrix4(c.inv);
        d = Math.min(d, c.box.distanceToPoint(this.local));
      }
      s.dist = d;
      const dd = Math.max(d, 0.01);
      for (const m of s.maps) {
        const ratio = m.texelsPerM * dd * k;
        let need = KIT_STREAM.forceFull ? (d < 400 ? 0 : FAR) : KIT_STREAM.forceFar ? FAR : this.level(ratio);
        // step to a coarser level only once clearly past its edge, so it does not flicker
        if (need > m.shown && this.level(ratio / 1.15) <= m.shown) need = m.shown;
        const target = m.pending >= 0 ? m.pending : m.shown;
        if (need === target) continue;
        m.gen++;
        if (need === FAR) {
          m.pending = -1;
          m.node.value = m.far;
          m.shown = FAR;
          if (m.held) this.free(m.held);
          m.held = null;
        } else if (need === m.shown) {
          m.pending = -1; // a load in flight is no longer wanted
        } else {
          m.pending = need;
          this.queue.push({ map: m, level: need, gen: m.gen, slot: s });
        }
      }
    }
    // drop stale jobs; the biggest missing detail first, then the nearest
    this.queue = this.queue.filter((j) => j.gen === j.map.gen);
    this.queue.sort((a, b) => b.map.shown - b.level - (a.map.shown - a.level) || a.slot.dist - b.slot.dist);
  }

  /** the coarsest level whose mip 0 is no finer than what the GPU samples */
  private level(texelsPerPx: number) {
    const lod = Math.log2(texelsPerPx / KIT_STREAM.margin);
    return Math.max(0, Math.min(FAR, Math.floor(lod)));
  }

  private pump(): void {
    if (this.busy) return;
    const job = this.queue.shift();
    if (!job) return;
    if (job.gen !== job.map.gen) return this.pump();
    this.busy = true;
    this.loader.load(
      levelUrl(job.map.url, job.level),
      (bitmap) => {
        this.busy = false;
        const tex = prepTexture(new THREE.Texture(bitmap as unknown as HTMLImageElement));
        if (this.dead) return this.free(tex);
        this.ready.push({ ...job, tex });
      },
      undefined,
      (err) => {
        this.busy = false; // a failed load keeps what is on screen
        if (job.gen === job.map.gen) job.map.pending = -1;
        console.warn("RESONANCE: kit texture failed", job.map.url, err);
      },
    );
  }

  private free(t: THREE.Texture) {
    t.dispose();
    (t.image as ImageBitmap | undefined)?.close?.();
  }

  dispose() {
    this.dead = true;
    for (const s of this.slots)
      for (const m of s.maps) {
        m.gen++;
        m.pending = -1;
        m.node.value = m.far;
        m.shown = FAR;
        if (m.held) this.free(m.held);
        m.held = null;
      }
    for (const r of this.ready) this.free(r.tex);
    this.ready = [];
    this.queue = [];
  }
}
