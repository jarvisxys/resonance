import { uniform } from "three/tsl";

// The FPV goggles look, switched on by the drone flight mode (drone/) and read by the city's
// post pipeline (Effects.tsx): a barrel-distorting wide lens, the goggles' darker corners,
// and for analog video the noise, line jitter and break-up of a 5.8 GHz link that grows
// with range.

export const FPV = {
  /** 0 = the normal city camera, 1 = the FPV lens */
  on: uniform(0),
  /** barrel distortion strength */
  barrel: uniform(0.34),
  /** 0 = clean digital HD, 1 = analog */
  analog: uniform(0),
  /** analog link noise 0..1 (range, obstruction) */
  noise: uniform(0),
};
