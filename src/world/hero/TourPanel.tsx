"use client";

import { useEffect } from "react";
import { districts } from "@/content";
import { leaveTour, useTour } from "../districts/tour";
import { useLine } from "../maglev/lift";
import styles from "./hero.module.css";

// The guided Loop line ride's panel: which stop, what happens there, and the train's
// timetable (it runs on the shared clock, so it leaves on its own). "Get off here"
// works while the doors are open at a stop; "Leave the ride" ends the guided ride and
// leaves Lyra where she is (aboard, she rides on as a free passenger).
// Keys: Enter or Space gets off at a stop; Escape leaves the ride.

const PHASE_TEXT: Record<string, string> = {
  toLift: "heading up to the platform",
  aboard: "on board",
  alighting: "stepping off",
};

export function TourPanel() {
  const { stop, order, phase, board } = useTour();
  const status = useLine((s) => s.status);
  const i = order[stop];
  const d = districts[i];
  const stopped = phase === "stopped";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Enter" || e.code === "Space") {
        if (useTour.getState().phase !== "stopped") return;
        e.preventDefault();
        leaveTour();
      } else if (e.code === "Escape") {
        leaveTour();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!d) return null;
  const detail = PHASE_TEXT[phase] ?? status ?? "";
  return (
    <nav className={styles.tour} aria-label="Loop line">
      <p className={styles.kicker}>
        Loop line · stop {String(stop + 1).padStart(2, "0")} / {String(order.length).padStart(2, "0")}
        {detail && <span className={styles.moving}> · {phase === "boarding" ? `at ${districts[board].name} · ${detail}` : detail}</span>}
      </p>
      <h2 className={styles.stopName}>{d.name}</h2>
      <p className={styles.stopHolds}>{d.holds}</p>
      <p className={styles.moment} aria-live="polite">
        {d.moment}
      </p>
      <div className={styles.tourActions}>
        <button type="button" className={`${styles.option} ${styles.primary}`} onClick={() => leaveTour()} disabled={!stopped}>
          <span className={styles.label}>Get off here</span>
          <span className={styles.desc}>{stopped ? `and explore ${d.name}` : "when the doors open"}</span>
        </button>
        <button type="button" className={styles.option} onClick={() => leaveTour({ fly: false })}>
          <span className={styles.label}>Leave the ride</span>
          <span className={styles.desc}>stay where you are</span>
        </button>
      </div>
    </nav>
  );
}
