"use client";

import { useEffect, useRef, useState } from "react";
import { loaderFlags, markLoad, SCENE_CAPTION, setStage, useLoad, type LoaderScene } from "../load";
import styles from "./hud.module.css";

// The DOM half of the loader. Server-rendered as a dark screen with a counter, so
// something is there from the first paint. Once a loader scene is built it fades the
// dark away to reveal it, moves the counter to a quiet readout at the bottom, and
// runs the stage machine: the counter is held back so the scene has time to play,
// the scene's ending can be skipped with a click or a key, and the handover dips to
// black before the city appears.

const PRE_CAP = 0.3; // the counter waits here until the scene is on screen
/** Seconds of scene before the counter may reach 100% (if the city is already in). */
/** a frame longer than this (s) is a stall (GPU warm-up), not scene time */
const STALL = 0.25;
const SCENE_MIN: Record<LoaderScene, number> = { assemble: 6.6, synth: 5, pod: 4.4, torch: 6.2 };
const NO_SCENE_AFTER = 2.5; // s after the city is ready with no scene: go without one
const OUTRO_MAX = 12; // s: a scene that never ends its outro is cut
const DIP_S = 0.45;
const REVEAL_S = 0.9;
const FADE_OUT_S = 1.1;

const ease = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export function LoaderHud() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const veilRef = useRef<HTMLDivElement>(null);
  const bootPct = useRef<HTMLSpanElement>(null);
  const bootFill = useRef<HTMLElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const fillRef = useRef<HTMLElement>(null);
  const stage = useLoad((s) => s.stage);
  const scene = useLoad((s) => s.scene);
  const failed = useLoad((s) => s.failed);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    markLoad("boot");
    const flags = loaderFlags();
    const hold = flags.includes("hold");
    const slow = flags.includes("slow");
    const t0 = performance.now();
    let last = t0;
    let shown = 0;
    let veil = 1;
    let fade = 0;
    // how long the scene has been playing: summed frame time (capped per frame), not the wall
    // clock, so a stall while the GPU warms up doesn't eat into the scene's minimum time
    let sceneT = -1;
    let outroAt = -1;
    let fullAt = -1;
    let noScene = false;
    let raf = 0;
    let lastPct = -1;

    const skip = () => {
      if (useLoad.getState().stage === "outro") setStage("handover");
    };
    window.addEventListener("pointerdown", skip);
    window.addEventListener("keydown", skip);

    const frame = (now: number) => {
      const raw = (now - last) / 1000;
      const dt = Math.min(raw, 0.05);
      last = now;
      const st = useLoad.getState();
      const since = (now - t0) / 1000;

      // ---- stage machine ----
      if (st.progress >= 1 && fullAt < 0) fullAt = now;
      if (st.stage === "boot" && st.sceneReady && st.scene) {
        setStage("scene");
        sceneT = 0;
      }
      if (!st.sceneReady && fullAt > 0 && (now - fullAt) / 1000 > NO_SCENE_AFTER) noScene = true;
      if (st.stage === "scene" && !st.scene) noScene = true; // the scene failed mid-way

      // ---- what the counter shows ----
      let cap = PRE_CAP;
      if (noScene) cap = 1;
      else if (sceneT >= 0 && st.scene) {
        sceneT += Math.min(raw, STALL); // a slow machine still gets real time; a hitch doesn't count
        cap = PRE_CAP + (1 - PRE_CAP) * ease(sceneT / SCENE_MIN[st.scene]);
      }
      if (slow) cap = Math.min(cap, since / 14);
      if (hold) cap = Math.min(cap, 0.94);
      const target = Math.min(st.progress, cap);
      shown += (target - shown) * (1 - Math.exp(-3.2 * dt));
      if (Math.abs(target - shown) < 0.002) shown = target;
      if (shown !== st.shown) useLoad.setState({ shown });

      if (!st.failed && shown >= 0.999 && !hold) {
        if (st.stage === "scene") {
          setStage("outro");
          outroAt = now;
        } else if (noScene && st.stage === "boot") setStage("handover");
      }
      const cut = !st.scene || (outroAt > 0 && (now - outroAt) / 1000 > OUTRO_MAX);
      if (useLoad.getState().stage === "outro" && cut) setStage("handover");

      // ---- the dark: away once the scene is on, back for the handover, then all out ----
      const stg = useLoad.getState().stage;
      if (st.failed) veil = 1;
      else if (stg === "scene" || stg === "outro") veil = Math.max(0, veil - dt / REVEAL_S);
      else if (stg === "handover") {
        veil = Math.min(1, veil + dt / DIP_S);
        if (veil >= 1) st.finish(); // the arrival starts underneath the black
      } else if (stg === "world") {
        veil = 1;
        fade = Math.min(1, fade + dt / FADE_OUT_S);
        if (fade >= 1) {
          setGone(true);
          return;
        }
      }
      veilRef.current!.style.opacity = String(ease(veil));
      wrapRef.current!.style.opacity = String(1 - ease(fade));

      const pct = Math.floor(shown * 100);
      if (pct !== lastPct) {
        lastPct = pct;
        const txt = String(pct).padStart(3, "0");
        bootPct.current!.textContent = txt;
        pctRef.current!.textContent = txt;
        bootFill.current!.style.transform = `scaleX(${shown})`;
        fillRef.current!.style.transform = `scaleX(${shown})`;
        wrapRef.current!.setAttribute("aria-valuenow", String(pct));
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", skip);
    };
  }, []);

  if (gone) return null;
  const caption = failed
    ? "3D unavailable / see /lite"
    : scene
      ? stage === "scene" || stage === "boot"
        ? SCENE_CAPTION[scene].work
        : SCENE_CAPTION[scene].done
      : "Tuning the ring";
  return (
    <div
      ref={wrapRef}
      className={styles.hud}
      data-stage={failed ? "failed" : stage}
      role="progressbar"
      aria-label="Loading the ring city"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
      aria-valuetext={caption}
    >
      <div className={styles.vignette} />
      <div ref={veilRef} className={styles.veil} />
      <div className={styles.boot} aria-hidden="true">
        <span ref={bootPct} className={styles.bootPct}>
          000
        </span>
        <span className={styles.track}>
          <i ref={bootFill} />
        </span>
        <span className={styles.bootLabel}>{failed ? caption : "Booting"}</span>
      </div>
      <div className={styles.readout} aria-hidden="true">
        <span className={styles.caption}>{caption}</span>
        <span className={styles.row}>
          <span className={styles.track}>
            <i ref={fillRef} />
          </span>
          <span ref={pctRef} className={styles.pct}>
            000
          </span>
        </span>
        <span className={styles.skip}>Click or press any key to skip</span>
      </div>
    </div>
  );
}
