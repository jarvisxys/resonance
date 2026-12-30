import { create } from "zustand";

// What the visitor can do at the projects' big screen. Walk up to it and F views it: the camera
// glides to frame it, arrows change project, a card shows the details, Esc (or F) steps back.

type FoundryHud = {
  /** F would view the screen right now */
  prompt: boolean;
  /** the screen is being viewed */
  focus: boolean;
  /** the project on the screen (index into content/projects) */
  current: number;
};

export const useFoundry = create<FoundryHud>()(() => ({ prompt: false, focus: false, current: 0 }));

/** asks the screen to open (the HUD button; F is read by the screen itself) */
export const foundryAction = { open: false };
export const openFoundry = () => {
  foundryAction.open = true;
};
export const closeFoundry = () => useFoundry.setState({ focus: false });

/** the next / previous project */
export function stepFoundry(d: number, total: number) {
  const { focus, current } = useFoundry.getState();
  if (!focus || total === 0) return;
  useFoundry.setState({ current: (current + d + total) % total });
}
