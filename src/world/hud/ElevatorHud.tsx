"use client";

import { useEffect } from "react";
import { callElevator, rideDown, useElevator } from "../elevator/state";
import prompt from "./linePrompt.module.css";

// The elevator's cues. At the station: "Ride to the Sky Deck" (then "arriving"). Riding: the
// car's altitude. On the deck: "Ride down" at the gates, and an Esc button that walks her back.

const pad3 = (n: number) => String(Math.max(0, n)).padStart(3, "0");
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
const readout = {
  position: "absolute",
  top: "clamp(16px, 4vh, 40px)",
  left: "50%",
  transform: "translateX(-50%)",
  zIndex: 4,
  fontFamily: "var(--font-mono), monospace",
  fontSize: 12,
  letterSpacing: "0.18em",
  textTransform: "uppercase",
  pointerEvents: "none",
} as const;

export function ElevatorHud({ aboard }: { aboard: boolean }) {
  const stage = useElevator((s) => s.stage);
  const hit = useElevator((s) => s.prompt);
  const alt = useElevator((s) => s.alt);

  useEffect(() => {
    if (!aboard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Escape" || useElevator.getState().stage !== "deck") return;
      rideDown();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [aboard]);

  if (!aboard) {
    if (stage === "ambient" && hit)
      return (
        <div className={prompt.wrap}>
          <button type="button" className={prompt.prompt} onClick={callElevator}>
            <kbd className={prompt.key}>F</kbd>
            <span>
              Ride to the Sky Deck
              <span className={prompt.where}> · 150 m</span>
            </span>
          </button>
        </div>
      );
    if (stage === "call")
      return (
        <div className={prompt.wrap}>
          <span className={prompt.prompt}>
            <span>
              Elevator arriving
              <span className={prompt.where}> · stay by the doors</span>
            </span>
          </span>
        </div>
      );
    return null;
  }

  const riding = stage === "up" || stage === "down";
  return (
    <>
      <p className={prompt.prompt} style={readout} aria-live="off">
        <span>
          {stage === "deck" ? "Sky Deck" : "Tether"}
          <span className={prompt.where}>
            {" "}
            · {pad3(alt)} m {riding ? (stage === "up" ? "▲" : "▼") : ""}
          </span>
        </span>
      </p>
      {stage === "deck" && hit && (
        <div className={prompt.wrap}>
          <button type="button" className={prompt.prompt} onClick={rideDown}>
            <kbd className={prompt.key}>F</kbd>
            <span>
              Ride down
              <span className={prompt.where}> · to the Docking Hub</span>
            </span>
          </button>
        </div>
      )}
      {stage === "deck" && (
        <button type="button" className={prompt.prompt} style={corner} onClick={rideDown}>
          <kbd className={prompt.key}>Esc</kbd>
          <span>Ride down</span>
        </button>
      )}
    </>
  );
}
