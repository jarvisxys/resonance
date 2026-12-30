// The Docking Hub's space elevator (the tether's ride: elevator.ts). Places are in the tether
// model's own Blender terms (D:\RESONANCE_assets\blender\scripts\buildings\tether_elevator.py):
// x across the front (ring s), y toward the boulevard (ring z = tether z − y), z up.

export const ELEVATOR = {
  district: 0,
  ds: 0,
  z: 46,
  /** the car's floor at the station and at the sky deck; the deck's floor */
  low: 0.06,
  high: 150.06,
  deck: 150,
  /** the car: top speed (m/s), acceleration (m/s²), and its waits at each end when nobody rides */
  car: { speed: 9, accel: 1.3, wait: [14, 9] as [number, number] },
  /** the cabin's middle and its doorway (y); the station's call ring; where she stops on the deck */
  cab: 4.75,
  doorway: 6.55,
  callRing: 10.8,
  deckOut: 9.0,
  /** the deck's ride-down spot, in front of its gates (y), and how near it the prompt shows */
  deckCall: 8.3,
  /** how near the call ring (m) the station's prompt shows */
  zone: 3.4,
  /** where she can drive on the deck: inside the balustrade, clear of the truss and the shaft */
  walk: { r: 11.25, truss: 3.07, shaftX: 2.9, shaftY: 7.3, pylon: [1.95, 7.75, 2.35, 8.05] as [number, number, number, number] },
  /** a door leaf's travel (m), and how long they take to open or close (s) */
  doors: { travel: 1.1, time: 1.2 },
  /** emissives behind the Watcher hologram stay this dim up to `clear` m, so it reads cleanly */
  holo: { dim: 0.38, from: 26, clear: 36 },
  fov: 58,
} as const;
