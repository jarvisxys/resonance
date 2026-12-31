"use client";

import { useEffect } from "react";
import { skipSummon, summonPortal, usePortal } from "../portal/state";
import { useWorld } from "../store";
import prompt from "./linePrompt.module.css";

// The portal tower's cues: at the gate "Summon the portal"; while the summon's cinematic plays, an
// Esc button that skips to the portal opening.

const corner = {
  position: "absolute",
  left: "clamp(16px, 3vw, 44px)",
  bottom: "clamp(44px, 6vh, 64px)",
  zIndex: 4,
  fontFamily: "var(--font-mono), monospace",
  fontSize: 11,
  letterSpacing: "0.12em",
  textTransform: "uppercase",
} as const;

export function PortalHud() {
  const stage = usePortal((s) => s.stage);
  const hit = usePortal((s) => s.prompt);
  const mode = useWorld((s) => s.mode);

  useEffect(() => {
    if (mode !== "portal") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Escape") return;
      skipSummon();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  if (mode === "portal")
    return (
      <button type="button" className={prompt.prompt} style={corner} onClick={skipSummon}>
        <kbd className={prompt.key}>Esc</kbd>
        <span>Skip</span>
      </button>
    );
  if (stage === "idle" && hit)
    return (
      <div className={prompt.wrap}>
        <button type="button" className={prompt.prompt} onClick={summonPortal}>
          <kbd className={prompt.key}>F</kbd>
          <span>
            Summon the portal
            <span className={prompt.where}> · Aditya&apos;s social world</span>
          </span>
        </button>
      </div>
    );
  return null;
}
