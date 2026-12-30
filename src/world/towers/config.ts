// The crafted Docking Hub tower (public/models/tower-tether.glb), replacing the block-out column in
// districts/landmarks.ts (which keeps invisible colliders). Broadcast Spire's portal tower is portal/.
//   tether  Docking Hub's space-elevator tether (district 0, Blender: tether_elevator.py), behind the
//           Watcher hologram: dark and quiet up to ~30 m so the hologram reads against it. A station
//           at its foot, a glass car Lyra rides (elevator/), a sky deck at 150 m, a cable on up to the
//           axis
// Tune here; towers.ts builds and runs them.

export const TOWERS = {
  tether: {
    model: "/models/tower-tether.glb",
    district: 0,
    ds: 0,
    z: 46,
    // the car and its ride: elevator/config.ts
    /** the cable from the relay node up toward the ring's axis (m) */
    cable: { from: 184, to: 316, r: 0.14 },
  },
  colors: {
    rail: "#cfe0ff",
    amber: "#ffad55",
    window: "#ffd29a",
    glow: "#bcd8ff",
    sign: "#7fe6ff",
    screen: "#3f9dff",
  },
};
