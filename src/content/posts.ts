import type { Post } from "./types";

// One entry = one glass display in Aditya's social world (through Broadcast Spire's portal) and one
// group on /lite. Its glass shows the account, then each of its items in turn with a drawing;
// href is the account (the display's Open button when no item is showing).
// LinkedIn (his profile and two posts) and GitHub (his repos) are real; YouTube, X, Instagram and
// the blog are PLACEHOLDERS waiting for his links.
export const posts: Post[] = [
  {
    platform: "LinkedIn",
    handle: "Aditya Kumar",
    title: "Robotics and reinforcement learning",
    date: "2026-10-09",
    href: "https://www.linkedin.com/in/aditya-kumar-856959298/",
    items: [
      {
        kind: "Post",
        title: "AdaptaDrive · Smart India Hackathon 2026",
        text: "Adaptive path planning and collision avoidance for unstructured Indian roads (PS SIH26037, MathWorks).",
        facts: ["Lane-following hit a pedestrian at 44 m; AdaptaDrive yielded, re-planned, finished 243 m", "Re-plans about 10 times a second over a risk map", "Over 60% of runs collision-free: best of 4 planners", "158 automated tests"],
        tags: ["#SIH2026", "#AutonomousVehicles", "#MATLAB", "#Simulink"],
        date: "2026-10-09",
        href: "https://www.linkedin.com/posts/aditya-kumar-856959298_sih2026-smartindiahackathon-autonomousvehicles-ugcPost-7514118608113864704-7Eoa/",
        art: "road",
      },
      {
        kind: "Post",
        title: "1st place · Institute Day 2026",
        text: "Our Digital Twin project won 1st Position in the Model Prototype Display at RGIPT.",
        facts: ["A Unity replica of the RGIPT campus", "A twin robotic arm with real-time servo control", "Live motor monitoring", "Controlled from a Meta Quest in XR"],
        tags: ["#DigitalTwin", "#XR", "#Unity3D", "#Robotics"],
        date: "2026-02-15",
        href: "https://www.linkedin.com/posts/aditya-kumar-856959298_proud-to-see-the-hard-work-of-our-team-getting-ugcPost-7428796335459586048-DKNV/",
        art: "twin",
      },
    ],
  },
  {
    platform: "GitHub",
    handle: "@jarvisxys",
    title: "Code for the robots, the twins and this city",
    date: "2026-12-31",
    href: "https://github.com/jarvisxys",
    items: [
      {
        kind: "Repo",
        title: "solaris-vipv",
        text: "A shading-aware digital twin for vehicle-integrated PV in electric vehicles (IEEE T-TE submission).",
        facts: ["Lidar city model and SUMO traffic", "Facet-level PV and power path", "Unity + Cesium twin"],
        tags: ["Python"],
        date: "2026-12-13",
        href: "https://github.com/jarvisxys/solaris-vipv",
        art: "sun",
      },
      {
        kind: "Repo",
        title: "geoinfer-airgap",
        text: "Offline building mapping from SAR and optical satellite images, air-gapped.",
        facts: ["U-Net on ONNX Runtime / TensorRT", "FastAPI + PostGIS job queue", "Trained on SpaceNet 6"],
        tags: ["Python"],
        date: "2026-11-12",
        href: "https://github.com/jarvisxys/geoinfer-airgap",
        art: "map",
      },
      {
        kind: "Repo",
        title: "AdaptaDrive-sih-26037",
        text: "Risk-aware, lane-free path planning for unstructured Indian roads: no lane graph, no HD map.",
        facts: ["MATLAB closed-loop simulation", "158 tests, 112 measured runs"],
        tags: ["MATLAB"],
        date: "2026-10-02",
        href: "https://github.com/jarvisxys/AdaptaDrive-sih-26037",
        art: "road",
      },
      {
        kind: "Repo",
        title: "resonance",
        text: "This city: the portfolio you are driving through.",
        facts: ["three.js on WebGPU", "Next.js"],
        tags: ["TypeScript"],
        date: "2026-12-31",
        href: "https://github.com/jarvisxys/resonance",
        art: "code",
      },
    ],
  },
  {
    platform: "YouTube",
    handle: "@handle",
    title: "Video title",
    date: "2026-01-01",
    href: "https://www.youtube.com/",
  },
  {
    platform: "X",
    handle: "@handle",
    title: "Post title",
    date: "2026-01-01",
    href: "https://x.com/",
  },
  {
    platform: "Instagram",
    handle: "@handle",
    title: "Post title",
    date: "2026-01-01",
    href: "https://www.instagram.com/",
  },
  {
    platform: "Blog",
    handle: "Notes",
    title: "Article title",
    date: "2026-01-01",
    href: "https://example.com/",
  },
];

/** how many items an account features, by what they are ("2 posts", "4 repos") */
export function countOf(post: Post) {
  const items = post.items ?? [];
  const kind = (items[0]?.kind ?? "post").toLowerCase();
  const what = items.every((it) => it.kind.toLowerCase() === kind) ? kind : "post";
  return `${items.length} ${what}${items.length === 1 ? "" : "s"}`;
}
