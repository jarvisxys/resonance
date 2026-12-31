"use client";

import { useCallback } from "react";
import { paint, screenVeil } from "../look/veil";

// The full-screen veil (look/veil.ts): one fixed layer over the canvas, under the HUD's buttons,
// never in the way of the pointer. Its colour and level are set from the frame loop.

export function Veil() {
  const ref = useCallback((el: HTMLDivElement | null) => {
    screenVeil.el = el;
    paint();
  }, []);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      style={{ position: "absolute", inset: 0, zIndex: 3, pointerEvents: "none", visibility: "hidden", opacity: 0, willChange: "opacity" }}
    />
  );
}
