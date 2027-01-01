import { useMemo } from "react";
import * as THREE from "three/webgpu";
import { useFrame } from "@react-three/fiber";
import { useLoad } from "../load";
import { socialStage } from "../social/stage";
import { TIERS, pinnedTier, useWorld, type Tier } from "../store";

// Picks the quality level (store.ts Tier) that a visitor's machine can carry.
//
//   the test drive  at the end of loading, the city's first picture is drawn a few times out of sight
//                   and timed, and the best level this machine can carry is taken from that. So the
//                   city already appears on the right one
//   the judge       then watches how long a frame typically takes while the visitor is in the city
//
// The loading screen itself does not count: shaders are being built behind it, so its frames are slow
// on every machine, and judging those sent good laptops into the city on the lowest level. A single
// long frame does not count either (a hitch is not cured by fewer pixels): what is compared is always
// the middle one of several.
//
// A level that proved too slow is tried again later, each time after a longer wait, so a passing load
// does not cost the picture for the rest of the visit, and the picture does not jump back and forth.

export const QUALITY = {
  /** slower than this (ms a frame, typically) goes one level down. 36 ms = 28 frames a second */
  slow: 36,
  /** the same while the arrival plays and the social world is still being built in the background:
   *  only a really slow picture is worth a visible change there (55 ms = 18 a second) */
  slowEarly: 55,
  /** quicker than this goes one level up. The next level draws up to 1.56 times the pixels, so it
   *  must stay under slow / 1.56. 21 ms = 48 a second */
  quick: 21,
  /** one judgement takes this many seconds of frames, and going up takes this many good ones in a row */
  window: 2.5,
  calm: 3,
  /** seconds without judging after the city appears, and after every change */
  settle: 3,
  /** a level that was too slow is tried again after this many seconds, doubled every time it fails */
  retry: 30,
  /** the "early" rule ends after this many seconds at the latest */
  early: 45,
  /** a frame longer than this (ms) is a pause, like another tab, and not a speed */
  pause: 500,
  /** the test drive. The first pictures still load things, so they are drawn until `enough` of them
   *  took about as long as the quickest (at most `close` times as long), but never more than `most`, or
   *  than `limit` seconds of drawing (waiting in a background tab does not count). The best level
   *  expected to stay under `slow` ms is taken, and drawn `first` times so that it is loaded too */
  test: { enough: 4, close: 1.2, most: 12, limit: 3.5, slow: 33, first: 4 },
  /** how a picture's time follows its level, measured: this share stays whatever its size (the rest
   *  goes with its pixels), and below "high" everything is this much lighter */
  fixed: 0.3,
  lighter: 0.9,
};

/** the picture's sharpness on a level, in screen pixels per page pixel. Fill-rate is the limit on
 *  integrated graphics chips, so even "high" stays below most laptop screens. */
export const dprFor = (tier: Tier) => {
  const device = typeof window === "undefined" ? 1 : window.devicePixelRatio;
  return tier === "high" ? Math.min(device, 1.25) : tier === "medium" ? 1 : 0.8;
};

const middle = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

/** how long a picture should take on a level, given what it takes on another (ms) */
const expected = (ms: number, on: Tier, to: Tier) => {
  const Q = QUALITY;
  const weight = (t: Tier) => (t === "high" ? 1 : Q.lighter);
  const pixels = (dprFor(to) / dprFor(on)) ** 2;
  return (ms * (Q.fixed + (1 - Q.fixed) * pixels) * weight(to)) / weight(on);
};

/** while `on`, Effects leaves the screen as it is: the test drive has the graphics chip to itself */
export const testDrive = { on: false };

/** times `draw` (the city on a level) out of sight and sets the level to start on */
export async function startLevel(gl: THREE.WebGPURenderer, draw: (tier: Tier) => void) {
  if (pinnedTier()) return;
  const T = QUALITY.test;
  const { tier, setTier } = useWorld.getState();
  const hidden = new THREE.RenderTarget(gl.domElement.width, gl.domElement.height);
  /** one picture; how long the slower of processor and graphics chip took (in the city they overlap) */
  const picture = async (level: Tier) => {
    await nextFrame(); // one per animation frame: the passes draw the scene once in each
    const t0 = performance.now();
    gl.setMRT(null);
    gl.setRenderTarget(hidden);
    draw(level);
    gl.setRenderTarget(null);
    const t1 = performance.now();
    // reading one pixel back waits until the picture is really finished
    await gl.readRenderTargetPixelsAsync(hidden, 0, 0, 1, 1);
    return Math.max(t1 - t0, performance.now() - t1);
  };
  try {
    testDrive.on = true;
    const took: number[] = [];
    let near: number[] = [];
    for (let spent = 0; took.length < T.most && near.length < T.enough && spent < T.limit * 1000; ) {
      const ms = await picture(tier);
      spent += ms;
      took.push(ms);
      const limit = Math.min(...took) * T.close;
      near = took.filter((t) => t <= limit);
    }
    const ms = middle(near);
    let i = TIERS.indexOf(tier);
    while (i > 0 && expected(ms, tier, TIERS[i]) > T.slow) i--;
    const level = TIERS[i];
    if (process.env.NODE_ENV !== "production")
      console.info(`test drive: ${ms.toFixed(0)} ms on ${tier} (${took.length} pictures), starts on ${level}`);
    if (level === tier) return;

    setTier(level);
    testDrive.on = false;
    // the canvas takes its new size, with the loading scene drawn on it again
    for (let n = 0; n < 3; n++) await nextFrame();
    hidden.setSize(gl.domElement.width, gl.domElement.height);
    testDrive.on = true;
    for (let n = 0; n < T.first; n++) await picture(level);
  } finally {
    testDrive.on = false;
    gl.setRenderTarget(null);
    hidden.dispose();
  }
}

class Judge {
  private frames: number[] = [];
  private collected = 0;
  private settle = QUALITY.settle * 1000;
  private good = 0;
  private now = 0;
  private held = new Map<Tier, { until: number; wait: number }>();

  /** takes one frame's length in ms; gives the level to change to, or null to stay */
  frame(ms: number, tier: Tier, early: boolean): Tier | null {
    if (ms > QUALITY.pause) return null;
    this.now += ms;
    if (this.settle > 0) {
      this.settle -= ms;
      return null;
    }
    this.frames.push(ms);
    this.collected += ms;
    if (this.collected < QUALITY.window * 1000) return null;
    const typical = middle(this.frames);
    this.frames = [];
    this.collected = 0;

    const i = TIERS.indexOf(tier);
    if (i > 0 && typical > (early && this.now < QUALITY.early * 1000 ? QUALITY.slowEarly : QUALITY.slow)) {
      const wait = (this.held.get(tier)?.wait ?? QUALITY.retry / 2) * 2;
      this.held.set(tier, { wait, until: this.now + wait * 1000 });
      return this.change(TIERS[i - 1]);
    }
    this.good = typical < QUALITY.quick ? this.good + 1 : 0;
    const up = TIERS[i + 1];
    return up && this.good >= QUALITY.calm && this.now >= (this.held.get(up)?.until ?? 0) ? this.change(up) : null;
  }

  private change(to: Tier) {
    this.good = 0;
    this.settle = QUALITY.settle * 1000;
    return to;
  }
}

/** mounted in the city's canvas, unless `?tier=` pins a level */
export function Quality() {
  const judge = useMemo(() => new Judge(), []);
  useFrame((_, dt) => {
    if (!useLoad.getState().done) return;
    const { tier, mode, setTier } = useWorld.getState();
    const next = judge.frame(dt * 1000, tier, mode === "intro" || !socialStage.ready);
    if (next) setTier(next);
  });
  return null;
}
