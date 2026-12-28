"use client";

import Link from "next/link";
import { signatureBot } from "@/content";
import { startTour } from "../districts/tour";
import { useDistrict } from "../districts/tracker";
import { useWorld } from "../store";
import styles from "./hero.module.css";

// Visitor flow step 3 (concept PDF): after the hero, choose how to see the ring.
// Any key, click or tap on the world still means Explore (input.ts).

/** quick: rises at once (after the cinematic entry, which the hologram built long before) */
export function HeroChoice({ reducedMotion, quick = false }: { reducedMotion: boolean; quick?: boolean }) {
  const setMode = useWorld((s) => s.setMode);
  return (
    <nav className={`${styles.choice} ${quick ? styles.quick : ""}`} aria-label="Choose how to explore">
      <p className={styles.kicker}>Choose your way in</p>
      <button type="button" className={`${styles.option} ${styles.primary}`} onClick={() => setMode("pilot")}>
        <span className={styles.label}>Explore</span>
        <span className={styles.desc}>Pilot {signatureBot.name} around the ring</span>
      </button>
      <button
        type="button"
        className={styles.option}
        onClick={() => startTour(useDistrict.getState().index, reducedMotion)}
      >
        <span className={styles.label}>Loop line</span>
        <span className={styles.desc}>A guided ride past all ten districts</span>
      </button>
      <Link href="/lite" className={styles.option}>
        <span className={styles.label}>Résumé</span>
        <span className={styles.desc}>The plain page, fast and accessible</span>
      </Link>
      <p className={`${styles.hint} ${styles.keys}`} aria-hidden="true">
        or press any key to explore
      </p>
      <p className={`${styles.hint} ${styles.touch}`} aria-hidden="true">
        or tap the city to explore
      </p>
    </nav>
  );
}
