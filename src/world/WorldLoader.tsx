"use client";

import dynamic from "next/dynamic";
import { LoaderHud } from "./loader/LoaderHud";

// three/webgpu touches `navigator`/`window` on import, so the world never renders on the server.
const World = dynamic(() => import("./World"), { ssr: false });

// The loader HUD is server-rendered as a plain dark layer with a counter and starts
// counting as soon as this small chunk hydrates, long before the 3D chunk arrives;
// the loader scene itself plays inside the world's canvas.
export function WorldLoader() {
  return (
    <>
      <World />
      <LoaderHud />
    </>
  );
}
