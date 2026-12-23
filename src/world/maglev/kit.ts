import { colors } from "@/styles/tokens";
import { LINE, STATION, stationS } from "./line";
import type { Span } from "./sweep";

// Numbers and colours shared by the two routes, the station kit and the physics.

/** Height of the train floor and the platforms. */
export const F = LINE.floorH;

export const C = {
  white: "#e6eeff",
  marker: colors.signalOrange,
  deck: "#1b1c22",
  graphite: "#23252c",
  panel: "#16171c",
  ceramic: colors.ceramic,
  cyan: colors.ionCyan,
};

/** Platform screen doors: the line they stand on, their glass height, the opening at each train door, the header's underside. */
export const SCREEN = { z: LINE.edge + 0.14, h: 2.3, gap: 1.9, header: 2.45 };
/** Each sliding leaf is half an opening wide and slides its own width. */
export const LEAF = SCREEN.gap / 2;

/** Wall route: the beam the train hangs from (bottom and top of its box, half its width, half the slot the hanger runs in). */
export const BEAM = { bottom: F + 4.32, top: F + 5.72, half: 1.15, slot: 0.2 };

/** Trench route: the channel's city-side wall and its floor. The lid is the street (h = 0). */
export const TRENCH = { inner: -53.5, bottom: -5.7 };

/** A station's span along the ring, from its centre: [centre + ds0, centre + ds1]. */
export const span = (i: number, ds0 = -STATION.half, ds1 = STATION.half): Span => [stationS(i) + ds0, stationS(i) + ds1];
