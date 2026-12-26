"use client";

import { useEffect } from "react";
import { armRise, useAssembly, pressMachine } from "../assembly/state";
import styles from "./linePrompt.module.css";

// The Assembly District's cue, in the Loop line prompt's place (they never overlap): at the
// Arm Works "Take an arm", at the Training Gym "Train the walkers". While driving an arm it
// shows the controls, the weld count, and on touch screens two buttons to raise and lower.

export function AssemblyPrompt() {
  const prompt = useAssembly((s) => s.prompt);
  const arm = useAssembly((s) => s.arm);
  const welds = useAssembly((s) => s.welds);
  const boosting = useAssembly((s) => s.boosting);

  // Escape lets go of the arm too
  useEffect(() => {
    if (!arm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape") pressMachine();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [arm]);

  if (!prompt && !boosting) return null;
  const hold = (v: number) => ({
    onPointerDown: () => (armRise.value = v),
    onPointerUp: () => (armRise.value = 0),
    onPointerLeave: () => (armRise.value = 0),
  });
  return (
    <div className={styles.wrap}>
      {prompt && (
        <button type="button" className={styles.prompt} onClick={pressMachine}>
          <kbd className={styles.key}>F</kbd>
          <span>
            {prompt.label}
            <span className={styles.where}> · {{ arm: "Arm Works", gym: "Training Gym", drone: "Drone Clinic" }[prompt.kind]}</span>
          </span>
        </button>
      )}
      {arm && (
        <>
          <p className={styles.status} aria-live="polite">
            <i aria-hidden="true" />
            Move the tool · Space up · Shift down · touch a part to weld · {welds} welds
          </p>
          <div className={styles.status} style={{ pointerEvents: "auto", gap: 12 }}>
            <button type="button" className={styles.prompt} aria-label="Raise the tool" {...hold(1)}>
              ▲
            </button>
            <button type="button" className={styles.prompt} aria-label="Lower the tool" {...hold(-1)}>
              ▼
            </button>
          </div>
        </>
      )}
      {boosting && !arm && (
        <p className={styles.status} aria-live="polite">
          <i aria-hidden="true" />
          Training x10 · watch the reward graph climb
        </p>
      )}
    </div>
  );
}
