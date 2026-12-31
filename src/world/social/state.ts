import { create } from "zustand";
import { socialStage } from "./stage";

// What the social world is doing, for its HUD (hud/SocialHud.tsx) and the city's portal flight.
//   off    not there (the city is drawn)
//   trip   flying in: the tunnel, out of the portal, down onto the plaza
//   world  driving round it: the displays wake as she nears, F views one (its posts step by hand),
//          its card opens the link
//   home   flying back into the portal, then out of the city's (portal/flight.ts)

export type SocialPhase = "off" | "trip" | "world" | "home";
export type SocialPrompt = { kind: "display"; i: number } | { kind: "gate" } | null;

type State = {
  phase: SocialPhase;
  prompt: SocialPrompt;
  /** the display being viewed (framed shot + card), or null */
  viewing: number | null;
  /** the displays viewed this visit (the HUD's six dots) */
  seen: boolean[];
  /** the card the viewed display shows: 0 its account, k its post k - 1 */
  card: number;
};

export const useSocial = create<State>(() => ({ phase: "off", prompt: null, viewing: null, seen: [], card: 0 }));

/** buttons and keys from the HUD, read once by the world's frame (state machine in SocialWorld):
 *  step: to the next display (+-1); card: through the viewed display's posts (+-1) */
export const socialAction = { skip: false, use: false, home: false, step: 0, card: 0, open: false, back: false };

/** the city's way back out: set by the portal flight when it hands over */
const bridge: { back: (() => void) | null } = { back: null };

/** the city's portal flight is through the face: take over (false if the world is not ready) */
export function enterSocial(back: () => void) {
  if (!socialStage.ready) return false;
  bridge.back = back;
  socialStage.active = true;
  useSocial.setState({ phase: "trip", prompt: null, viewing: null });
  return true;
}

/** done here: hand back to the city, which throws her out of its portal */
export function leaveSocial() {
  socialStage.active = false;
  useSocial.setState({ phase: "off", prompt: null, viewing: null });
  const back = bridge.back;
  bridge.back = null;
  back?.();
}

export const skipSocial = () => (socialAction.skip = true);
export const goHome = () => (socialAction.home = true);
export const viewStep = (d: number) => (socialAction.step = d);
export const cardStep = (d: number) => (socialAction.card = d);
export const openLink = () => (socialAction.open = true);
export const closeView = () => (socialAction.back = true);
export const pressPrompt = () => (socialAction.use = true);
