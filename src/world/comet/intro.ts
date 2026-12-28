import { create } from "zustand";

/** Which entry runs after the loader: the street one (comet/flight.ts cometLook, the
 *  default) or the cinematic one (comet/cinema.ts). Dev: ?intro=cinema|street. */
export const COMET_INTRO = {
  mode: "street" as "street" | "cinema",
};
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  const q = new URLSearchParams(window.location.search).get("intro");
  if (q === "cinema" || q === "street") COMET_INTRO.mode = q;
}

/** While the cinematic entry runs, the HUD and the hero choice wait (set by the camera). */
export const useCinemaVeil = create<{ on: boolean }>(() => ({ on: COMET_INTRO.mode === "cinema" }));
