"use client";

import { useEffect } from "react";
import { useThree } from "@react-three/fiber";
import type * as THREE from "three/webgpu";
import { cityFog } from "./atmosphere";

/** Puts the city's air (haze + ground mist, look/atmosphere.ts) on the scene. */
export function CityAir() {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const scene = get().scene as THREE.Scene & { fogNode?: unknown };
    scene.fogNode = cityFog();
    return () => {
      scene.fogNode = null;
    };
  }, [get]);
  return null;
}
