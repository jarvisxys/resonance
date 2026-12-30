import type { Project } from "./types";

// Aditya's projects, most important first (the big screen at Foundry Bays starts with the first).
// His sheet: D:\RESONANCE_assets\content\03_foundry_projects\PROJECTS.md, media in its numbered
// folders; clips are graded and compressed into public/video/projects. Entries titled "Project
// title 0N" are PLACEHOLDERS until he sends the rest.
export const projects: Project[] = [
  {
    title: "SOLARIS-Twin",
    subtitle: "A digital twin of Phoenix for solar EVs",
    year: 2026,
    role: "Solo, designed and built the whole system",
    stack: ["Python", "Unity", "Cesium for Unity", "SUMO", "PDAL", "GDAL/Rasterio", "GeoPandas", "Embree", "pvlib", "Numba", "DuckDB", "Snakemake"],
    summary:
      "I built a 3D copy of downtown Phoenix from 5.28 billion lidar points and drove a solar-covered electric car through it in simulated traffic. The twin tracks the shade on every panel of the car through a full year, so you can see how much charge the sun really gives once buildings and trees get in the way. I built the lidar-to-3D city pipeline, the traffic simulation, the solar and shading engine, and the Unity + Cesium visual twin.",
    result:
      "In open sky the sun covers 83% of the car's daily driving energy. With city shade that falls to 51% for a suburban commuter and 26% for someone who parks downtown.",
    tagline: "Sun power 83% in open sky, 26% downtown",
    links: [{ label: "GitHub", href: "https://github.com/jarvisxys/solaris-vipv" }],
    media: {
      webm: "/video/projects/solaris-twin.webm",
      mp4: "/video/projects/solaris-twin.mp4",
      poster: "/images/projects/solaris-twin-poster.webp",
    },
  },
  {
    title: "RESONANCE",
    year: 2026,
    role: "Design and build",
    stack: ["Next.js", "three.js WebGPU", "React Three Fiber", "Blender"],
    summary: "This portfolio: a ring city in orbit that plays one song, together.",
    result: "10 districts, hand-built",
    links: [{ label: "Source", href: "https://github.com/jarvisxys/resonance" }],
  },
  {
    title: "Project title 03",
    year: 2025,
    role: "Your role",
    stack: ["Python", "PyTorch", "Gymnasium"],
    summary: "One or two lines on what it does and what you did.",
    links: [],
  },
  {
    title: "Project title 04",
    year: 2025,
    role: "Your role",
    stack: ["C++", "ROS 2", "Gazebo"],
    summary: "One or two lines on what it does and what you did.",
    links: [],
  },
  {
    title: "Project title 05",
    year: 2024,
    role: "Your role",
    stack: ["Arduino", "C", "Sensors"],
    summary: "One or two lines on what it does and what you did.",
    links: [],
  },

];
