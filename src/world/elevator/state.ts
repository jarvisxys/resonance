import { create } from "zustand";

// What the HUD needs from the elevator (elevator.ts), and the car's live state the tether's
// materials and doors read (towers/towers.ts).

export type ElevatorStage =
  | "ambient" // running by itself; the call prompt shows at the station
  | "call" // coming down for her
  | "board" // doors open, she rolls in, turns round, doors close
  | "up"
  | "outDeck"
  | "deck" // she drives the sky deck
  | "boardDeck"
  | "down"
  | "outStation";

type ElevatorHud = {
  stage: ElevatorStage;
  /** at the station's call ring (pilot), or at the deck's gates (deck) */
  prompt: boolean;
  /** the car's height, whole metres (for the ride's readout) */
  alt: number;
};

export const useElevator = create<ElevatorHud>()(() => ({ stage: "ambient", prompt: false, alt: 0 }));

/** the car: floor height and speed; doors 0 shut .. 1 open */
export const tetherCar = { h: 0.06, v: 0, carDoor: 0, stationDoor: 0, deckGate: 0 };

/** the HUD's buttons (the F key does the same) */
export const elevatorAction = { call: false, down: false };
export const callElevator = () => (elevatorAction.call = true);
export const rideDown = () => (elevatorAction.down = true);
