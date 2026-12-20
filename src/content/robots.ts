import type { Robot } from "./types";

// PLACEHOLDER: robots named in the concept PDF; years, roles and parts are stand-ins.
export const robots: Robot[] = [
  {
    mark: "Mk-I",
    name: "eYRC PacBot",
    year: 2023,
    task: "Path planning, wall following, maze traversal and pellet collection with a ghost.",
    role: "Role to be added",
    parts: ["chassis", "motors", "controller", "sensors", "power", "code"],
    future: "A patrol bot that runs the district's conveyor maze.",
  },
  {
    mark: "Mk-II",
    name: "Digital Twin robot",
    year: 2024,
    task: "Prize-winning robot mirrored by a live digital twin.",
    role: "Role to be added",
    parts: ["chassis", "motors", "controller", "sensors", "power", "code"],
    future: "A giant arm mirrored by its own hologram.",
  },
];
