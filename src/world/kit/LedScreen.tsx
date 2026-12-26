"use client";

import { useEffect, useMemo, useState } from "react";
import * as THREE from "three/webgpu";
import { float, fract, mix, smoothstep, texture, time, uv, vec2, vec3 } from "three/tsl";
import { districtCenter } from "../ring/layout";
import { frameAt } from "../ring/geometry";
import { usePrefersReducedMotion } from "../renderer";
import { KIT_PLACED } from "./kit";

// The LED-skin tower's facade (Broadcast Spire, idea #31) playing a video in LED bars. A thin
// shell just outside the baked skin of kit type Ca: the same rounded shaft, the clip laid over
// the street face and round its corners, dim bars elsewhere, a light sweep every few seconds.

export const LED_SCREEN = {
  key: "Ca" as const,
  /** VP9 WebM first (plays in every engine incl. builds without H.264), H.264 MP4 as fallback */
  src: { webm: "/video/led-tower.webm", mp4: "/video/led-tower.mp4" },
  /** the shaft in Blender metres (building_c_cyber.py _led): w x d, corner radius, bottom, top */
  w: 16,
  d: 12,
  r: 4,
  h0: 7,
  h1: 86,
  /** how far outside the baked skin the shell sits */
  offset: 0.07,
  /** the clip's window: centred on the street face, this wide round the shaft, from h up to h1 */
  clipW: 35,
  clipH0: 24,
  /** LED bars: one every `pitch` m, lit for `duty` of it */
  pitch: 0.5,
  duty: 0.55,
  gain: 1.9,
  /** the light sweep: every `sweepEvery` s, `sweepW` m wide */
  sweepEvery: 9,
  sweepW: 1.4,
  /** with reduced motion the clip holds this frame */
  stillAt: 2.5,
};

/** The shaft's outline in Blender XY, counter-clockwise from the right side (as kit_lib's prism). */
function outline(w: number, d: number, r: number, seg = 10) {
  const pts: [number, number][] = [];
  const cs: [number, number, number][] = [
    [w / 2 - r, d / 2 - r, 0],
    [-w / 2 + r, d / 2 - r, 90],
    [-w / 2 + r, -d / 2 + r, 180],
    [w / 2 - r, -d / 2 + r, 270],
  ];
  for (const [cx, cy, a0] of cs)
    for (let i = 0; i <= seg; i++) {
      const a = ((a0 + (90 * i) / seg) * Math.PI) / 180;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  return pts;
}

/** The shell: a wall round the outline, uv = (metres round the perimeter, height). */
function shellGeometry() {
  const S = LED_SCREEN;
  const o = S.offset;
  const pts = outline(S.w + 2 * o, S.d + 2 * o, S.r + o);
  pts.push(pts[0]);
  const pos: number[] = [];
  const uvs: number[] = [];
  let u = 0;
  pts.forEach(([bx, by], i) => {
    if (i) u += Math.hypot(bx - pts[i - 1][0], by - pts[i - 1][1]);
    // kit frame: x = -Blender X, y = up, z = Blender Y
    pos.push(-bx, S.h0, by, -bx, S.h1, by);
    uvs.push(u, S.h0, u, S.h1);
  });
  const idx: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** Where the street face's middle falls in perimeter metres (right side, back, left, then front). */
function frontCentre() {
  const S = LED_SCREEN;
  const r = S.r + S.offset;
  const arc = (Math.PI * r) / 2;
  return arc + (S.w - 2 * S.r) + arc + (S.d - 2 * S.r) + arc + (S.w - 2 * S.r) / 2;
}

function makeMaterial(video: THREE.VideoTexture, still: boolean) {
  const S = LED_SCREEN;
  const p = uv();
  const u = p.x;
  const h = p.y;
  // the clip's own coordinates; outside 0..1 it is off
  const cu = u.sub(frontCentre()).div(S.clipW).add(0.5);
  const cv = h.sub(S.clipH0).div(S.h1 - S.clipH0);
  const inside = smoothstep(0, 0.01, cu)
    .mul(smoothstep(0, 0.01, float(1).sub(cu)))
    .mul(smoothstep(0, 0.01, cv))
    .mul(smoothstep(0, 0.01, float(1).sub(cv)));
  const clip = texture(video, vec2(cu.clamp(0, 1), cv.clamp(0, 1))).rgb;
  // tie the clip to the tower's cool LEDs a little
  const tinted = mix(clip, clip.mul(vec3(0.85, 0.95, 1.12)), 0.35);
  // off the clip: slow deep-blue bands drifting up
  const t = still ? float(0) : time;
  const idle = vec3(0.03, 0.07, 0.2).mul(fract(h.mul(0.04).sub(t.mul(0.05))).mul(0.6).add(0.4));
  const picture = mix(idle, tinted.mul(S.gain), inside);
  // the bars
  const f = fract(h.div(S.pitch));
  const bar = smoothstep(0, 0.08, f).mul(float(1).sub(smoothstep(S.duty - 0.05, S.duty, f)));
  // a sweep of light up the shaft
  const hb = fract(t.div(S.sweepEvery)).mul(S.h1 - S.h0 + 20).add(S.h0 - 10);
  const sweep = still ? float(0) : float(1).sub(smoothstep(0, S.sweepW, h.sub(hb).abs())).mul(0.9);
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  m.colorNode = picture
    .add(vec3(0.35, 0.7, 1).mul(sweep))
    .mul(bar)
    .add(vec3(0.004, 0.008, 0.02));
  return m;
}

export function LedScreen() {
  const still = usePrefersReducedMotion();
  const placement = KIT_PLACED.find((p) => p.key === LED_SCREEN.key);

  // the video and its texture live with the mount (dev mode mounts twice: each gets its own)
  const [tex, setTex] = useState<THREE.VideoTexture | null>(null);
  useEffect(() => {
    const v = document.createElement("video");
    v.src = v.canPlayType('video/webm; codecs="vp9"') ? LED_SCREEN.src.webm : LED_SCREEN.src.mp4;
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.crossOrigin = "anonymous";
    v.preload = "auto";
    const t = new THREE.VideoTexture(v);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false;
    // the shell appears once the first frame is in
    const ready = () => setTex(t);
    v.addEventListener("loadeddata", ready, { once: true });
    const start = () => void v.play().catch(() => {});
    const hold = () => {
      v.currentTime = LED_SCREEN.stillAt;
    };
    if (still) {
      v.addEventListener("loadedmetadata", hold, { once: true });
    } else {
      start();
      // browsers may refuse autoplay until the page is touched; try again on the first input
      window.addEventListener("pointerdown", start, { once: true });
      window.addEventListener("keydown", start, { once: true });
    }
    return () => {
      window.removeEventListener("pointerdown", start);
      window.removeEventListener("keydown", start);
      v.removeEventListener("loadedmetadata", hold);
      v.removeEventListener("loadeddata", ready);
      v.pause();
      v.removeAttribute("src");
      v.load();
      t.dispose();
    };
  }, [still]);

  const geo = useMemo(() => shellGeometry(), []);
  const mat = useMemo(() => (tex ? makeMaterial(tex, still) : null), [tex, still]);
  useEffect(() => () => mat?.dispose(), [mat]);
  useEffect(() => () => geo.dispose(), [geo]);

  const matrix = useMemo(() => {
    if (!placement) return null;
    const m = frameAt(districtCenter(placement.district) + placement.ds, placement.z, 0);
    if (placement.flip) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    return m;
  }, [placement]);

  if (!matrix || !mat) return null;
  return (
    <group matrix={matrix} matrixAutoUpdate={false}>
      <mesh geometry={geo} material={mat} />
    </group>
  );
}
