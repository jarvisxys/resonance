import type { Project } from "./types";

// PLACEHOLDER: one stand-in entry; the portfolio itself is the only real one so far.
export const projects: Project[] = [
  {
    title: "RESONANCE",
    year: 2026,
    role: "Design and build",
    stack: ["Next.js", "three.js WebGPU", "React Three Fiber", "Web Audio"],
    summary: "This portfolio: a ring city in orbit that plays one song, together.",
    links: [{ label: "Source", href: "https://github.com/jarvisxys/resonance" }],
  },
  {
    title: "Project title",
    year: 2025,
    role: "Your role",
    stack: ["Stack", "goes", "here"],
    summary: "One or two lines on what it does and what you did.",
    links: [],
  },
];
