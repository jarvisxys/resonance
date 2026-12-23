"use client";

import { districts } from "@/content";
import { callLift, useLine } from "../maglev/lift";
import styles from "./linePrompt.module.css";

// The Loop line's on-screen cue, bottom centre: at a lift door, a button to ride it
// (F on a keyboard); on a platform or aboard, one line of timetable ("Next train 0:42",
// "Next stop · Origin Quarters · 0:07"). Text only changes about once a second.

export function LinePrompt() {
  const prompt = useLine((s) => s.prompt);
  const status = useLine((s) => s.status);
  const lifting = useLine((s) => s.lifting);
  if (!prompt && !status) return null;
  return (
    <div className={styles.wrap}>
      {prompt && !lifting && (
        <button type="button" className={styles.prompt} onClick={callLift}>
          <kbd className={styles.key}>F</kbd>
          <span>
            {prompt.toLine ? `Lift ${prompt.dir} to the Loop line` : `Lift ${prompt.dir} to the street`}
            <span className={styles.where}> · {districts[prompt.station].name}</span>
          </span>
        </button>
      )}
      {status && (
        <p className={styles.status} aria-live="polite">
          <i aria-hidden="true" />
          {status}
        </p>
      )}
    </div>
  );
}
