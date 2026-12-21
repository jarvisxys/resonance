import Link from "next/link";
import { profile } from "@/content";
import { WorldLoader } from "@/world/WorldLoader";
import styles from "./world.module.css";

// "/" is the 3D world. The canvas is client-only; this HUD is server-rendered so
// name, role and a contact route are on screen before WebGPU even starts.
export default function Home() {
  return (
    <main className={styles.stage}>
      <WorldLoader />

      <header className={styles.hud}>
        <p className={styles.kicker}>RESONANCE / ring city in orbit</p>
        <h1 className={styles.name}>{profile.name}</h1>
        <p className={styles.role}>{profile.role}</p>
        <nav className={styles.actions} aria-label="Primary">
          <a href={`mailto:${profile.email}`}>Contact</a>
          <Link href="/lite">Résumé (/lite)</Link>
        </nav>
      </header>

      <p className={styles.status} aria-hidden="true">
        PHASE 2 / districts + ring map
      </p>
    </main>
  );
}
