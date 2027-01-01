import { create } from "zustand";
import { uniform } from "three/tsl";
import type { FormStage } from "@/contact/ContactForm";

// The message desk: Lyra near it (prompt), the form open (focus), how the message is doing, and what
// has been typed so far (the desk's own screen shows it). `away`: the form is set aside while the
// message flies, so nothing covers Earth. `turning`: it waits while the camera watches the dish swing
// to Earth (desk.ts).

type CommsHud = { prompt: boolean; focus: boolean; stage: FormStage; draft: string; away: boolean; turning: boolean };

export const useComms = create<CommsHud>()(() => ({ prompt: false, focus: false, stage: "write", draft: "", away: false, turning: false }));

/** asks the desk to open (the HUD button; F is read by the desk itself) */
export const commsAction = { open: false };
export const openDesk = () => {
  commsAction.open = true;
};
/** steps back from the desk; what was typed is let go with the form */
export const closeDesk = () => useComms.setState({ focus: false, away: false, turning: false });
/** enough of the dish turning: on to the desk */
export const toDesk = () => useComms.setState({ turning: false });

/** the last key pressed in the form, in any of its fields (Lyra types it: writer.ts) */
export const strokes = { n: 0, key: "" };
export const stroke = (key: string) => {
  strokes.n++;
  strokes.key = key;
};

// What the shaders read, set by uplink.ts every frame.

/** the antenna's turn: 0 parked .. 1 on Earth */
export const aimed = uniform(0);
/** the signal on its way up: its front along the path (0 the desk .. 1 the feed), how strong */
export const signalAt = uniform(0);
export const signalOn = uniform(0);
/** the dish alight while the words leave it */
export const firing = uniform(0);
