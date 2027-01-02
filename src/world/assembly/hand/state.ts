import { create } from "zustand";

// What the giant hand shares with the HUD: whether F can call it, and how far a visit is.

/** nobody aboard; on the way down; down in the lab; on the way back up */
export type HandStage = "idle" | "down" | "lab" | "up";

export const useHand = create<{ stage: HandStage; prompt: boolean }>()(() => ({ stage: "idle", prompt: false }));

/** the HUD's buttons (F and Esc do the same) */
export const handAction = { call: false, skip: false };
export const callHand = () => (handAction.call = true);
export const skipRide = () => (handAction.skip = true);
