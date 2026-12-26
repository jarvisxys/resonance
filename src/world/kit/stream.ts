import * as THREE from "three/webgpu";
import type { TextureNode } from "three/webgpu";

// Kit texture streaming. Every kit type always has its small "far" textures (1/8 size,
// npm run kit-far). The full bakes load only while the camera is within `near` of one of
// the type's copies, and are freed again past `far`. Past ~300 m a building is small
// enough on screen that the GPU samples mip 3 or lower of the full texture anyway, which
// is what the far copy holds, so the swap costs no detail. One texture is decoded (off the
// main thread) and uploaded per frame, so loading never stalls the render.

export const KIT_STREAM = {
  near: 320, // m from the camera: start loading the full textures
  far: 380, // m: free them again (the gap stops flicker at the edge)
  every: 0.2, // s between distance checks
  anisotropy: 8,
  /** dev: `?kit=full` keeps every full texture loaded (to compare against streaming) */
  forceFull: typeof window !== "undefined" && new URLSearchParams(window.location.search).get("kit") === "full",
};

export const farUrl = (url: string) => url.replace("/textures/kit/", "/textures/kit/far/");

export function prepTexture(tx: THREE.Texture) {
  tx.colorSpace = THREE.SRGBColorSpace;
  tx.flipY = false; // glTF UV convention
  tx.anisotropy = KIT_STREAM.anisotropy;
  tx.needsUpdate = true;
  return tx;
}

type Slot = {
  urls: string[]; // full lit, emit, albedo
  nodes: TextureNode[]; // the material texture nodes, in the same order
  far: THREE.Texture[];
  spots: THREE.Vector3[]; // world positions of every copy
  full: (THREE.Texture | null)[];
  want: boolean;
  gen: number; // bumps on each want change, so a late load for an old want is dropped
};

type Renderer = { initTexture?: (t: THREE.Texture) => void };

export class KitStreamer {
  private slots: Slot[] = [];
  private queue: { slot: Slot; i: number; gen: number }[] = [];
  private ready: { slot: Slot; i: number; gen: number; tex: THREE.Texture }[] = [];
  private busy = false;
  private wait = 0;
  private loader = new THREE.ImageBitmapLoader().setOptions({
    imageOrientation: "none",
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  private dead = false;

  add(urls: string[], nodes: TextureNode[], far: THREE.Texture[], spots: THREE.Vector3[]) {
    this.slots.push({ urls, nodes, far, spots, full: urls.map(() => null), want: false, gen: 0 });
  }

  update(dt: number, cam: THREE.Vector3, gl: Renderer) {
    // at most one finished texture goes to the GPU and into its material per frame
    const r = this.ready.shift();
    if (r) {
      if (r.gen === r.slot.gen && r.slot.want) {
        gl.initTexture?.(r.tex);
        r.slot.full[r.i] = r.tex;
        r.slot.nodes[r.i].value = r.tex;
      } else this.free(r.tex);
    }

    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = KIT_STREAM.every;
      for (const s of this.slots) {
        let d = Infinity;
        for (const p of s.spots) d = Math.min(d, p.distanceTo(cam));
        const want = KIT_STREAM.forceFull || (s.want ? d < KIT_STREAM.far : d < KIT_STREAM.near);
        if (want === s.want) continue;
        s.want = want;
        s.gen++;
        if (want) s.urls.forEach((_, i) => this.queue.push({ slot: s, i, gen: s.gen }));
        else this.drop(s);
      }
      // nearest first
      this.queue = this.queue.filter((q) => q.gen === q.slot.gen);
      this.queue.sort((a, b) => this.dist(a.slot, cam) - this.dist(b.slot, cam));
    }
    this.pump();
  }

  private dist(s: Slot, cam: THREE.Vector3) {
    let d = Infinity;
    for (const p of s.spots) d = Math.min(d, p.distanceTo(cam));
    return d;
  }

  private pump(): void {
    if (this.busy) return;
    const q = this.queue.shift();
    if (!q) return;
    if (q.gen !== q.slot.gen) return this.pump();
    this.busy = true;
    this.loader.load(
      q.slot.urls[q.i],
      (bitmap) => {
        this.busy = false;
        const tex = prepTexture(new THREE.Texture(bitmap as unknown as HTMLImageElement));
        if (this.dead) return this.free(tex);
        this.ready.push({ ...q, tex });
      },
      undefined,
      () => {
        this.busy = false; // a failed load keeps the far texture
      },
    );
  }

  private drop(s: Slot) {
    s.full.forEach((t, i) => {
      s.nodes[i].value = s.far[i];
      if (t) this.free(t);
      s.full[i] = null;
    });
  }

  private free(t: THREE.Texture) {
    t.dispose();
    const img = t.image as ImageBitmap | undefined;
    img?.close?.();
  }

  dispose() {
    this.dead = true;
    for (const s of this.slots) this.drop(s);
    for (const r of this.ready) this.free(r.tex);
    this.ready = [];
    this.queue = [];
  }
}
