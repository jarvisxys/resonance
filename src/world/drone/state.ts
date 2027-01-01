import { create } from "zustand";
import { useWorld } from "../store";
import { CAMERA, MODE_ORDER, type FlightMode } from "./config";

// The drone session: where it launches from, the OSD's slow-changing state (React) and the
// telemetry the OSD reads straight from the flight loop every animation frame (no renders).

export type View = "fpv" | "chase";
export type Video = "hd" | "analog";

type DroneHud = {
  mode: FlightMode;
  view: View;
  video: Video;
  armed: boolean;
  crashed: boolean;
  tilt: number;
  calibrating: boolean;
  help: boolean;
  warn: string | null;
  setMode: (m: FlightMode) => void;
};

export const useDrone = create<DroneHud>()((set) => ({
  mode: "cine",
  view: "fpv",
  video: "hd",
  armed: false,
  crashed: false,
  tilt: CAMERA.tilt,
  calibrating: false,
  help: true,
  warn: null,
  setMode: (mode) => set({ mode }),
}));

export const nextMode = (m: FlightMode) => MODE_ORDER[(MODE_ORDER.indexOf(m) + 1) % MODE_ORDER.length];

/** read by the OSD every frame */
export const telemetry = {
  alt: 0,
  speed: 0,
  vario: 0,
  volts: 16.8,
  amps: 0,
  used: 0,
  thr: 0,
  time: 0,
  /** attitude relative to the local horizon (radians): pitch up +, roll right + */
  pitch: 0,
  roll: 0,
  heading: 0,
  /** home: distance (m) and the direction to it relative to the nose (radians) */
  home: 0,
  homeDir: 0,
  lq: 100,
  crashes: 0,
};

/** the pad to launch from, in ring coordinates; set by the Assembly District */
export const launch = { s: 0, z: 0, h: 0, yaw: 0, set: false };

/** commands from the OSD's buttons to the flight loop */
export const droneCmd = { arm: false, reset: false };

export function startDrone() {
  if (!launch.set) return;
  useDrone.setState({ armed: false, crashed: false, warn: null });
  droneCmd.reset = true;
  useWorld.getState().setMode("drone");
}

export function exitDrone() {
  useDrone.setState({ armed: false, crashed: false, calibrating: false });
  useWorld.getState().setMode("pilot");
}

// dev-only: the review scripts read the flight's telemetry
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") Object.assign(window, { __tel: telemetry, __drone: { start: startDrone, state: useDrone, launch } });
