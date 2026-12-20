"use client";

import dynamic from "next/dynamic";

// three/webgpu touches `navigator`/`window` on import, so the world never renders on the server.
export const WorldLoader = dynamic(() => import("./World"), { ssr: false });
