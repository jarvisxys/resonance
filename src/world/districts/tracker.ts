import { create } from "zustand";
import { districts } from "@/content";
import { deltaS } from "../ring/geometry";
import { DISTRICT_LEN, PLAZA, districtAt, districtCenter } from "../ring/layout";

// Which district the Probe is in, for the HUD (ring map, current name) and the road
// display. Written from the frame loop only when something changes.

/** Within this distance of a district's centre you are "in" it: the plaza plus its gateways. */
export const INSIDE = PLAZA + 26;

type DistrictState = {
  /** Nearest district (always set). */
  index: number;
  /** Inside its plaza and gateways, where the road shows its name. */
  inside: boolean;
  /** Set while a Take-me-to jump is under way (the target index). */
  travelling: number | null;
};

export const useDistrict = create<DistrictState>()(() => ({ index: 0, inside: true, travelling: null }));

/** Called every frame with the Probe's s; cheap, and only writes on change. */
export function trackDistrict(s: number) {
  const index = districtAt(s);
  const inside = Math.abs(deltaS(districtCenter(index), s)) < INSIDE;
  const cur = useDistrict.getState();
  if (cur.index !== index || cur.inside !== inside) useDistrict.setState({ index, inside });
}

/** 0..1 around the ring, 0 = Docking Hub, matching the ring map. */
export const ringFraction = (s: number) => (((s / DISTRICT_LEN) % districts.length) + districts.length) % districts.length / districts.length;
