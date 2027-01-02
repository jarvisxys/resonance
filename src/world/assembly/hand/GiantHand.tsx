"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useLoader, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../../gltf";
import { warmViews } from "../../look/warm";
import { HAND } from "./config";
import { HandModel, type HandMaps } from "./model";
import { poses } from "./motion";
import { Visit } from "./ride";

// The giant hand in its hatch (config.ts says which module does what). It loads in its own Suspense
// boundary (World.tsx), so the city never waits on it. Its visit runs before Lyra's own frame and the
// camera's (priority -2): while the hand carries her, it places both.

const KEYS = Object.keys(HAND.textures) as (keyof typeof HAND.textures)[];

export function GiantHand({ reducedMotion }: { reducedMotion: boolean }) {
  const gltf = useLoader(GLTFLoader, HAND.model, withMeshopt);
  const list = useLoader(THREE.TextureLoader, KEYS.map((k) => HAND.textures[k]));
  const hand = useMemo(() => new HandModel(gltf.scene, Object.fromEntries(KEYS.map((k, i) => [k, list[i]])) as HandMaps, reducedMotion), [gltf, list, reducedMotion]);
  const visit = useMemo(() => new Visit(hand, reducedMotion), [hand, reducedMotion]);
  useEffect(() => () => hand.dispose(), [hand]);
  useEffect(() => hand.hang(), [hand]);
  useEffect(() => {
    const views = () => visit.warmViews();
    warmViews.add(views);
    return () => {
      warmViews.delete(views);
      visit.dispose();
    };
  }, [visit]);

  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    // dev: the hand for review scripts, and the picture of its surroundings that its metal mirrors
    const around = async (x: number, y: number, h: number, size: number) => {
      const { captureAround } = await import("../../look/capture");
      hand.root.visible = false;
      const views = await captureAround(gl as unknown as THREE.WebGPURenderer, scene, hand.point(x, y, h, new THREE.Vector3()), size);
      hand.root.visible = true;
      return views;
    };
    const { player } = visit;
    // the four states its light was baked in
    const show = (at: "up" | "dock" | "cage" | "shaft") => {
      const down = at !== "up";
      player.set({ hand: poses[at === "up" ? "rest" : at === "dock" ? "board" : "cage"], pitch: down ? 90 : 13, yaw: 0, lift: at === "up" ? 8 : at === "shaft" ? -5.6 : -1.26, door: down ? 1 : 0, bridge: at === "dock" ? 1 : 0 });
    };
    Object.assign(window, { __hand: { hand, visit, player, around, show, hold: false } });
  }, [hand, visit, gl, scene]);

  useFrame((state, dt) => {
    const d = state.camera.position.distanceTo(hand.point(0, 0, 6, new THREE.Vector3()));
    hand.detail(d);
    if (d > HAND.still && !visit.riding) return;
    const held = process.env.NODE_ENV !== "production" && (window as unknown as { __hand?: { hold: boolean } }).__hand?.hold;
    visit.frame(dt, state.camera as THREE.PerspectiveCamera, state.size.width / state.size.height, held);
  }, -2);
  return (
    <>
      <primitive object={hand.root} />
      <primitive object={hand.deck} />
    </>
  );
}
