"use client";

import { useEffect, useRef } from "react";
import { projects } from "@/content/projects";
import { closeFoundry, openFoundry, stepFoundry, useFoundry } from "../foundry/state";
import prompt from "./linePrompt.module.css";
import styles from "./foundry.module.css";

// The big screen's cue and card. Near it: "View projects". While viewing: the project's card
// beside the framed screen, arrows (and ← → / A D, swipe on the card) for the next one, Esc or F
// to step back.

const pad = (n: number) => String(n).padStart(2, "0");

export function FoundryHud() {
  const hit = useFoundry((s) => s.prompt);
  const focus = useFoundry((s) => s.focus);
  const current = useFoundry((s) => s.current);
  const total = projects.length;
  const swipe = useRef(0);

  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape") closeFoundry();
      else if (e.code === "ArrowRight" || e.code === "KeyD") stepFoundry(1, total);
      else if (e.code === "ArrowLeft" || e.code === "KeyA") stepFoundry(-1, total);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus, total]);

  if (focus) {
    const i = current;
    const p = projects[i];
    if (!p) return null;
    return (
      <aside
        className={styles.card}
        role="dialog"
        aria-label={`Project: ${p.title}`}
        onPointerDown={(e) => (swipe.current = e.clientX)}
        onPointerUp={(e) => {
          const dx = e.clientX - swipe.current;
          if (Math.abs(dx) > 50) stepFoundry(dx < 0 ? 1 : -1, total);
        }}
      >
        <p className={styles.kicker}>
          Foundry Bays · projects
          <span>
            {pad(i + 1)} / {pad(total)}
          </span>
        </p>
        <h2 className={styles.title} aria-live="polite">
          {p.title}
        </h2>
        {p.subtitle && <p className={styles.subtitle}>{p.subtitle}</p>}
        <p className={styles.meta}>
          {p.year} · {p.role}
        </p>
        <p className={styles.summary}>{p.summary}</p>
        {p.result && <p className={styles.result}>{p.result}</p>}
        <ul className={styles.stack}>
          {p.stack.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        {p.links.length > 0 && (
          <p className={styles.links}>
            {p.links.map((l) => (
              <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
                {l.label} ↗
              </a>
            ))}
          </p>
        )}
        <div className={styles.controls}>
          <button type="button" aria-label="Previous project" onClick={() => stepFoundry(-1, total)}>
            ←
          </button>
          <span className={styles.dots} aria-hidden="true">
            {projects.map((_, k) => (
              <i key={k} data-on={k === i || undefined} />
            ))}
          </span>
          <button type="button" aria-label="Next project" onClick={() => stepFoundry(1, total)}>
            →
          </button>
          <button type="button" className={styles.back} onClick={closeFoundry}>
            <kbd>Esc</kbd> Back
          </button>
        </div>
      </aside>
    );
  }

  if (!hit) return null;
  return (
    <div className={prompt.wrap}>
      <button type="button" className={prompt.prompt} onClick={openFoundry}>
        <kbd className={prompt.key}>F</kbd>
        <span>
          View projects
          <span className={prompt.where}> · Big screen</span>
        </span>
      </button>
    </div>
  );
}
