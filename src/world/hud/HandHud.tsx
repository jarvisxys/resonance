"use client";

import { useEffect } from "react";
import { callHand, skipRide, useHand } from "../assembly/hand/state";
import { useWorld } from "../store";
import styles from "./handHud.module.css";
import prompt from "./linePrompt.module.css";

// The giant hand's cues: at its console "Call the hand"; on the ride an Esc button that goes on to the
// next part; down below, the name of the floor.

export function HandHud() {
  const stage = useHand((s) => s.stage);
  const hit = useHand((s) => s.prompt);
  const riding = useWorld((s) => s.mode) === "hand";

  useEffect(() => {
    if (!riding) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Escape") return;
      skipRide();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [riding]);

  if (!riding)
    return hit ? (
      <div className={prompt.wrap}>
        <button type="button" className={prompt.prompt} onClick={callHand}>
          <kbd className={prompt.key}>F</kbd>
          <span>
            Call the hand
            <span className={prompt.where}> · Robotics Lab</span>
          </span>
        </button>
      </div>
    ) : null;
  return (
    <>
      {stage === "lab" && (
        <div className={styles.floor} role="status">
          <p className={styles.level}>Level −1</p>
          <p className={styles.name}>Robotics Lab</p>
          <p className={styles.note}>This floor opens soon.</p>
        </div>
      )}
      <button type="button" className={`${prompt.prompt} ${styles.skip}`} onClick={skipRide}>
        <kbd className={prompt.key}>Esc</kbd>
        <span>Skip</span>
      </button>
    </>
  );
}
