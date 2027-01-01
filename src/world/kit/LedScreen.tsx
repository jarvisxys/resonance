"use client";

import { useEffect, useMemo, useState } from "react";
import * as THREE from "three/webgpu";
import { abs, exp, float, floor, fract, length, mix, mod, sin, smoothstep, step, texture, time, uv, vec2, vec3 } from "three/tsl";
import { districtCenter } from "../ring/layout";
import { frameAt } from "../ring/geometry";
import { usePrefersReducedMotion } from "../renderer";
import { KIT_PLACED } from "./kit";
import { roadDeck } from "../road/config";
import { hungMaterial, sheen } from "../road/sheen";

// The LED-skin tower's facade (Broadcast Spire, idea #31) playing a video in LED bars. A thin
// shell just outside the baked skin of kit type Ca: the same rounded shaft, the clip laid over
// the street face and round its corners, dim bars elsewhere, a light sweep every few seconds.
// Every few seconds a transition runs over the clip, in turn: the picture resolving out of big
// LED blocks, a scan line drawing it in, LED rows glitching sideways with split colour, a ripple
// from its middle. A thin cyan light frames the clip.

export const LED_SCREEN = {
  key: "Ca" as const,
  /** VP9 WebM first (plays in every engine incl. builds without H.264), H.264 MP4 as fallback */
  src: { webm: "/video/led-tower.webm", mp4: "/video/led-tower.mp4" },
  /** the shaft in Blender metres (building_c_cyber.py _led, widened 1.5x on 2026-12-30): w x d,
   *  corner radius, bottom, top */
  w: 24,
  d: 18,
  r: 6,
  h0: 7,
  h1: 86,
  /** how far outside the baked skin the shell sits */
  offset: 0.07,
  /** the clip's window: centred on the street face, this wide round the shaft, from h up to h1
   *  (the clip is 9:16: (h1 - clipH0) x 9/16 wide keeps it true; 40.5 m covers the whole street
   *  face and a little round each corner) */
  clipW: 40.5,
  clipH0: 14,
  /** LED bars: one every `pitch` m, lit for `duty` of it */
  pitch: 0.5,
  duty: 0.55,
  gain: 1.9,
  /** the light sweep: every `sweepEvery` s, `sweepW` m wide */
  sweepEvery: 9,
  sweepW: 1.4,
  /** with reduced motion the clip holds this frame */
  stillAt: 2.5,
  /** the transitions: one every `fxEvery` s, each `fxLength` s long, in turn */
  fxEvery: 4.5,
  fxLength: 1.4,
  /** the frame light round the clip */
  frame: 0.9,
};

const hash = (x: THREE.Node<"float">) => fract(sin(x.mul(12.9898)).mul(43758.5453));
const ease = (x: THREE.Node<"float">) => x.mul(x).mul(float(3).sub(x.mul(2)));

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
  const t = still ? float(0) : time;
  // the clip's own coordinates; outside 0..1 it is off
  const cu = u.sub(frontCentre()).div(S.clipW).add(0.5);
  const cv = h.sub(S.clipH0).div(S.h1 - S.clipH0);
  const aspect = S.clipW / (S.h1 - S.clipH0);

  // ---- the transition now running: which (0..3, in turn) and how far (k 0..1; 1 = none)
  const cyc = t.div(S.fxEvery);
  const fx = mod(floor(cyc), 4);
  const k = still ? float(1) : fract(cyc).mul(S.fxEvery / S.fxLength).clamp(0, 1);
  const on = float(1).sub(step(0.999, k));
  const is = (i: number) => step(abs(fx.sub(i)), 0.5).mul(on);
  const e = ease(k);
  // 0: big LED blocks resolving into the picture
  const cells = mix(float(5), float(260), e.mul(e));
  const block = vec2(floor(cu.mul(cells.mul(aspect))).add(0.5).div(cells.mul(aspect)), floor(cv.mul(cells)).add(0.5).div(cells));
  // 1: a scan line drawing the picture in from the bottom
  const line = e.mul(1.15).sub(0.05);
  const below = step(cv, line);
  const scanGlow = exp(abs(cv.sub(line)).mul(-90));
  // 2: LED rows thrown sideways, with the colour split
  const row = floor(cv.mul(70));
  const jolt = hash(row.add(floor(t.mul(24)).mul(7.1))).sub(0.5).mul(step(0.55, hash(row.mul(3.7).add(floor(t.mul(12)))))).mul(0.18).mul(float(1).sub(e));
  // 3: a ripple from the middle
  const dc = vec2(cu.sub(0.5).mul(aspect), cv.sub(0.5));
  const dist = length(dc);
  const front = dist.sub(e.mul(1.1));
  const ring = exp(abs(front).mul(-14)).mul(float(1).sub(e));
  const push = dc.div(dist.max(0.001)).mul(sin(front.mul(60)).mul(ring).mul(0.018));

  const w0 = is(0);
  const w2 = is(2);
  const w3 = is(3);
  const base = vec2(cu, cv);
  const q = mix(base, block, w0).add(vec2(jolt.mul(w2), 0)).add(push.mul(w3));
  const qc = vec2(q.x.clamp(0, 1), q.y.clamp(0, 1));
  const split = w2.mul(float(1).sub(e)).mul(0.012).add(w3.mul(ring).mul(0.006));
  const r = texture(video, vec2(qc.x.add(split).clamp(0, 1), qc.y)).r;
  const g = texture(video, qc).g;
  const b2 = texture(video, vec2(qc.x.sub(split).clamp(0, 1), qc.y)).b;
  const clip = vec3(r, g, b2);
  const inside = smoothstep(0, 0.01, cu)
    .mul(smoothstep(0, 0.01, float(1).sub(cu)))
    .mul(smoothstep(0, 0.01, cv))
    .mul(smoothstep(0, 0.01, float(1).sub(cv)));
  // tie the clip to the tower's cool LEDs a little
  const tinted = mix(clip, clip.mul(vec3(0.85, 0.95, 1.12)), 0.35);
  // off the clip (and above the scan line while it draws): slow deep-blue bands drifting up
  const idle = vec3(0.03, 0.07, 0.2).mul(fract(h.mul(0.04).sub(t.mul(0.05))).mul(0.6).add(0.4));
  const shown = inside.mul(mix(float(1), below, is(1)));
  const flash = w0.mul(float(1).sub(e)).mul(0.6);
  const picture = mix(idle, tinted.mul(S.gain).mul(flash.add(1)), shown);
  const cyan = vec3(0.35, 0.85, 1);
  const fxLight = cyan
    .mul(scanGlow.mul(is(1)).mul(2.2).add(ring.mul(w3).mul(0.9)))
    .mul(inside);
  // the frame round the clip: a thin cyan line just outside it, breathing
  const ox = abs(cu.sub(0.5)).sub(0.5).mul(S.clipW);
  const oy = abs(cv.sub(0.5)).sub(0.5).mul(S.h1 - S.clipH0);
  const edge = exp(abs(ox.max(oy).sub(0.35)).mul(-6)).mul(step(oy, 0.6)).mul(step(ox, 0.6));
  const frame = cyan.mul(edge).mul(S.frame).mul(sin(t.mul(1.3)).mul(0.25).add(0.75));
  // the bars
  const f = fract(h.div(S.pitch));
  const bar = smoothstep(0, 0.08, f).mul(float(1).sub(smoothstep(S.duty - 0.05, S.duty, f)));
  // a sweep of light up the shaft
  const hb = fract(t.div(S.sweepEvery)).mul(S.h1 - S.h0 + 20).add(S.h0 - 10);
  const sweep = still ? float(0) : float(1).sub(smoothstep(0, S.sweepW, h.sub(hb).abs())).mul(0.9);
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  m.colorNode = picture
    .add(fxLight)
    .add(vec3(0.35, 0.7, 1).mul(sweep))
    .mul(bar)
    .add(frame)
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

  // the screen's light on the street (road/sheen.ts)
  useEffect(() => {
    if (!roadDeck() || !matrix || !mat || !placement) return;
    const hung = hungMaterial(mat.colorNode as THREE.Node<"vec3">, false, THREE.DoubleSide);
    const down = sheen.city.hang(geo, hung, matrix, districtCenter(placement.district) + placement.ds);
    return () => {
      down();
      hung.dispose();
    };
  }, [geo, mat, matrix, placement]);

  if (!matrix || !mat) return null;
  return (
    <group matrix={matrix} matrixAutoUpdate={false}>
      <mesh geometry={geo} material={mat} />
    </group>
  );
}
