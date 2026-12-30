import { uniform } from "three/tsl";

/** The portal tower's power, 0..1. At rest (0) the stone, the ring and the cables stay dark and
 *  only the signs shine; the summon (next) raises it, and the gate's light, the veins, the crystal
 *  and the cables' pulses come up with it (tower.ts). */
export const portalPower = uniform(0);
