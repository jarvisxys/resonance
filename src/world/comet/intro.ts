import { create } from "zustand";

/** Which entry runs after the loader: the cinematic one (comet/cinema.ts, the default since
 *  2026-12-30) or the street one (comet/flight.ts cometLook, archived to compare again in the
 *  last phase). Dev: ?intro=cinema|street. */
export const COMET_INTRO = {
  mode: "cinema" as "street" | "cinema",
};
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  const q = new URLSearchParams(window.location.search).get("intro");
  if (q === "cinema" || q === "street") COMET_INTRO.mode = q;
}

/** While the cinematic entry runs, the HUD and the hero choice wait (set by the camera). */
export const useCinemaVeil = create<{ on: boolean }>(() => ({ on: COMET_INTRO.mode === "cinema" }));
