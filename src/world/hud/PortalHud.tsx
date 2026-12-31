"use client";

import { useEffect } from "react";
import { enterPortal, skipSummon, summonPortal, usePortal } from "../portal/state";
import { useSocial } from "../social/state";
import { useWorld } from "../store";
import prompt from "./linePrompt.module.css";

// The portal tower's cues: at the gate "Summon the portal", and once it is open "Enter the portal";
// while a cinematic plays (the summon, the flight in), an Esc button that skips ahead.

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
  const flying = usePortal((s) => s.flying);
  const mode = useWorld((s) => s.mode);
  // through the portal the social world has its own HUD (SocialHud)
  const away = useSocial((s) => s.phase) !== "off";

  useEffect(() => {
    if (mode !== "portal" || away) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Escape") return;
      skipSummon();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, away]);

  if (away) return null;
  if (mode === "portal")
    return (
      <button type="button" className={prompt.prompt} style={corner} onClick={skipSummon}>
        <kbd className={prompt.key}>Esc</kbd>
        <span>Skip</span>
      </button>
    );
  if ((stage === "idle" || stage === "open") && hit && !flying) {
    const open = stage === "open";
    return (
      <div className={prompt.wrap}>
        <button type="button" className={prompt.prompt} onClick={open ? enterPortal : summonPortal}>
          <kbd className={prompt.key}>F</kbd>
          <span>
            {open ? "Enter the portal" : "Summon the portal"}
            <span className={prompt.where}> · Aditya&apos;s social world</span>
          </span>
        </button>
      </div>
    );
  }
  return null;
}
