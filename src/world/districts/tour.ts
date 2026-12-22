import { create } from "zustand";
import { districts } from "@/content";
import { input } from "../input";
import { useWorld } from "../store";
import { takeMeTo } from "./travel";

// The Loop line (concept PDF: a guided ride stopping at every district; tap or press to
// advance). For now each leg is the Take-me-to flight; when the maglev train exists it
// takes over the legs and this stays the same.

type TourState = {
  active: boolean;
  /** Index into `order`. */
  stop: number;
  order: number[];
};

export const useTour = create<TourState>()(() => ({ active: false, stop: 0, order: [] }));

/** Starts at the next district after `from` and rides all the way round back to it. */
export function startTour(from: number, reducedMotion: boolean) {
  const n = districts.length;
  const order = Array.from({ length: n }, (_, k) => (from + 1 + k) % n);
  useTour.setState({ active: true, stop: 0, order });
  useWorld.getState().setMode("tour");
  takeMeTo(order[0], reducedMotion);
}

export function nextStop(reducedMotion: boolean) {
  const { active, stop, order } = useTour.getState();
  if (!active) return;
  if (stop + 1 >= order.length) {
    leaveTour();
    return;
  }
  useTour.setState({ stop: stop + 1 });
  takeMeTo(order[stop + 1], reducedMotion);
}

/** Gets off the train and hands Lyra to the visitor. Safe to call when no tour is on. */
export function leaveTour() {
  if (useTour.getState().active) useTour.setState({ active: false });
  input.hopQueued = false; // Space advanced the tour; it shouldn't also hop on the way out
  if (useWorld.getState().mode !== "pilot") useWorld.getState().setMode("pilot");
}
