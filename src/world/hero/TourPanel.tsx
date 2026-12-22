"use client";

import { useEffect } from "react";
import { districts } from "@/content";
import { leaveTour, nextStop, useTour } from "../districts/tour";
import { useDistrict } from "../districts/tracker";
import styles from "./hero.module.css";

// The Loop line's panel: which stop, what happens there, next stop or get off.
// Keys: Right arrow, Enter or Space for the next stop; Escape to get off.

export function TourPanel({ reducedMotion }: { reducedMotion: boolean }) {
  const { stop, order } = useTour();
  const travelling = useDistrict((s) => s.travelling);
  const i = order[stop];
  const d = districts[i];
  const last = stop + 1 >= order.length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "ArrowRight" || e.code === "Enter" || e.code === "Space") {
        e.preventDefault();
        nextStop(reducedMotion);
      } else if (e.code === "Escape") {
        leaveTour();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reducedMotion]);

  if (!d) return null;
  return (
    <nav className={styles.tour} aria-label="Loop line">
      <p className={styles.kicker}>
        Loop line · stop {String(stop + 1).padStart(2, "0")} / {String(order.length).padStart(2, "0")}
        {travelling !== null && <span className={styles.moving}> · arriving</span>}
      </p>
      <h2 className={styles.stopName}>{d.name}</h2>
      <p className={styles.stopHolds}>{d.holds}</p>
      <p className={styles.moment} aria-live="polite">
        {d.moment}
      </p>
      <div className={styles.tourActions}>
        <button type="button" className={`${styles.option} ${styles.primary}`} onClick={() => nextStop(reducedMotion)}>
          <span className={styles.label}>{last ? "Finish the loop" : "Next stop"}</span>
          {!last && <span className={styles.desc}>{districts[order[stop + 1]].name}</span>}
        </button>
        <button type="button" className={styles.option} onClick={() => leaveTour()}>
          <span className={styles.label}>Get off here</span>
          <span className={styles.desc}>and explore</span>
        </button>
      </div>
    </nav>
  );
}
