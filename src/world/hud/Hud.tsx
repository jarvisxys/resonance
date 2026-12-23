"use client";

import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { districts } from "@/content";
import { leaveTour } from "../districts/tour";
import { takeMeTo } from "../districts/travel";
import { useDistrict } from "../districts/tracker";
import { RingMap } from "./RingMap";
import styles from "./hud.module.css";

// The always-on HUD from the concept PDF (visitor flow, step 5), bottom right:
// the ring map, where you are, Take me to, sound, and how many visitors are online.
// The name, role, contact and /lite link stay top left (server-rendered, app/page.tsx).
// Sound and visitors are placeholders until the music engine (phase 4) and
// multiplayer (phase 5) exist; their state lives here so those phases plug straight in.

type HudState = {
  muted: boolean;
  /** null until the multiplayer server reports (phase 5). */
  online: number | null;
  setMuted: (m: boolean) => void;
};

export const useHud = create<HudState>()((set) => ({
  muted: true, // sound stays off until the visitor turns it on (PDF section 09)
  online: null,
  setMuted: (muted) => set({ muted }),
}));

export function Hud({ reducedMotion }: { reducedMotion: boolean }) {
  const index = useDistrict((s) => s.index);
  const inside = useDistrict((s) => s.inside);
  const travelling = useDistrict((s) => s.travelling);
  const { muted, online, setMuted } = useHud();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  const go = (i: number) => {
    setOpen(false);
    leaveTour({ fly: false }); // a Take-me-to always hands Lyra to the visitor (off the train, out of the intro)
    takeMeTo(i, reducedMotion);
  };

  // close the menu on Escape or a click elsewhere
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const shown = travelling ?? index;
  const d = districts[shown];

  return (
    <nav className={styles.hud} aria-label="Ring map and travel">
      <div className={styles.controls}>
        <div className={styles.menuWrap} ref={menu}>
          <button type="button" className={styles.button} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Take me to
          </button>
          {open && (
            <ul className={styles.menu}>
              {districts.map((dd, i) => (
                <li key={dd.id}>
                  <button type="button" onClick={() => go(i)} aria-current={i === index ? "location" : undefined}>
                    <span className={styles.num}>{String(i + 1).padStart(2, "0")}</span>
                    <span className={styles.menuName}>{dd.name}</span>
                    <span className={styles.menuHolds}>{dd.holds}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <button type="button" className={styles.button} aria-pressed={!muted} onClick={() => setMuted(!muted)}>
          {muted ? "Sound off" : "Sound on"}
        </button>
        <span className={styles.online} title="Visitors online (multiplayer arrives in phase 5)">
          <i aria-hidden="true" />
          {online ?? 1} online
        </span>
      </div>

      <RingMap onPick={go} />

      <p className={styles.where} aria-live="polite">
        <span className={styles.whereLabel}>{travelling !== null ? "Travelling to" : inside ? "You are in" : "Near"}</span>
        <span className={styles.whereName}>{d.name}</span>
        <span className={styles.whereHolds}>{d.holds}</span>
      </p>
    </nav>
  );
}
