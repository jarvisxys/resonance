"use client";

import { use, useEffect, useMemo } from "react";
import * as THREE from "three/webgpu";
import { frameAt } from "./geometry";
import { getLayout, type Building, type Sign } from "./layout";
import { MeshBuilder } from "./meshBuilder";
import { FACADE_TILE_H, FACADE_TILE_W, atlasUV, loadCityTextures } from "./textures";
import { texture } from "three/tsl";
import { airClear } from "../look/atmosphere";
import { roadDeck } from "../road/config";
import { flipRound, hungMaterial, sheen } from "../road/sheen";

// The whole city is ~6 draw calls: one merged mesh per facade style, plus holo and
// screen sign meshes. Geometry is built once from the seeded layout.

const BAY_U = 1 / 32;
const ROOF_UV = 0.5 / 32;

const v = () => new THREE.Vector3();

function addBuilding(mb: MeshBuilder, b: Building) {
  const m = frameAt(b.s, b.z, 0);
  const X = v().setFromMatrixColumn(m, 0);
  const Y = v().setFromMatrixColumn(m, 1);
  const Z = v().setFromMatrixColumn(m, 2);
  const O = v().setFromMatrixColumn(m, 3);
  const hx = b.ls / 2;
  const hz = b.lz / 2;
  const y0 = -0.6;
  const H = b.h - y0;
  const P = (x: number, y: number, z: number) =>
    O.clone().addScaledVector(X, x).addScaledVector(Y, y).addScaledVector(Z, z);

  const uo = b.u0 * BAY_U;
  const vo = b.v0 * BAY_U;
  const side = (origin: THREE.Vector3, uAxis: THREE.Vector3, len: number, n: THREE.Vector3) => {
    const a = origin;
    const bq = origin.clone().addScaledVector(uAxis, len);
    const c = bq.clone().addScaledVector(Y, H);
    const d = a.clone().addScaledVector(Y, H);
    const u1 = uo + len / FACADE_TILE_W;
    const v1 = vo + H / FACADE_TILE_H;
    mb.quad(a, bq, c, d, n, [uo, vo, u1, vo, u1, v1, uo, v1]);
  };

  const nX = X.clone().negate();
  const nZ = Z.clone().negate();
  side(P(-hx, y0, hz), X, b.ls, Z); // +z face
  side(P(hx, y0, -hz), nX, b.ls, nZ); // -z face
  side(P(hx, y0, hz), nZ, b.lz, X); // +s face
  side(P(-hx, y0, -hz), Z, b.lz, nX); // -s face
  // roof
  const r = ROOF_UV;
  mb.quad(P(-hx, b.h, hz), P(hx, b.h, hz), P(hx, b.h, -hz), P(-hx, b.h, -hz), Y, [r, r, r, r, r, r, r, r]);
}

function addSign(mb: MeshBuilder, sg: Sign, flip: boolean) {
  const m = frameAt(sg.s, sg.z, sg.h);
  const X = v().setFromMatrixColumn(m, 0);
  const Y = v().setFromMatrixColumn(m, 1);
  const Z = v().setFromMatrixColumn(m, 2);
  const O = v().setFromMatrixColumn(m, 3);

  // u axis runs left-to-right for a viewer facing the sign; u x Y = normal.
  let u: THREE.Vector3;
  let n: THREE.Vector3;
  if (sg.axis === "s") {
    const f = sg.facing;
    u = X.clone().multiplyScalar(f);
    n = Z.clone().multiplyScalar(f);
  } else {
    const f = flip ? -1 : 1;
    u = Z.clone().multiplyScalar(-f);
    n = X.clone().multiplyScalar(f);
  }
  const hw = sg.w / 2;
  const hh = sg.hgt / 2;
  const off = flip ? n.clone().multiplyScalar(0.02) : new THREE.Vector3();
  const corner = (cu: number, cv: number) =>
    O.clone().add(off).addScaledVector(u, cu * hw).addScaledVector(Y, cv * hh);

  const { u0, u1, v0, v1 } = atlasUV(sg.cell);
  // (su, sv) in 0..1 across the sign -> atlas uv; vertical signs read top to bottom.
  const map = (su: number, sv: number): [number, number] =>
    sg.vertical
      ? [u0 + (1 - sv) * (u1 - u0), v0 + su * (v1 - v0)]
      : [u0 + su * (u1 - u0), v0 + sv * (v1 - v0)];

  mb.quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), n, [
    ...map(0, 0),
    ...map(1, 0),
    ...map(1, 1),
    ...map(0, 1),
  ] as [number, number, number, number, number, number, number, number]);
}

export function City() {
  const tex = use(loadCityTextures());
  const layout = getLayout();

  const { facadeGeos, holoGeo, screenGeo } = useMemo(() => {
    const builders = [new MeshBuilder(), new MeshBuilder(), new MeshBuilder()];
    for (const b of layout.buildings) addBuilding(builders[b.style], b);
    const holo = new MeshBuilder();
    const screen = new MeshBuilder();
    for (const sg of layout.signs) {
      if (sg.holo) {
        addSign(holo, sg, false);
        if (sg.axis === "z") addSign(holo, sg, true); // readable from both directions
      } else {
        addSign(screen, sg, false);
      }
    }
    return {
      facadeGeos: builders.map((b) => b.build()),
      holoGeo: holo.build(),
      screenGeo: screen.build(),
    };
  }, [layout]);

  const materials = useMemo(() => {
    // Lambert, not PBR: the night city is lit by its own windows, and facades cover
    // most of the screen, so per-pixel cost matters more than specular detail here.
    const facade = tex.facades.map(
      (f, i) =>
        new THREE.MeshLambertMaterial({
          map: f.map,
          emissiveMap: f.emissive,
          emissive: new THREE.Color(1, 1, 1),
          emissiveIntensity: [1.2, 1.6, 1.7][i],
        }),
    );
    // additive: faded by the air rather than fogged toward its colour (look/atmosphere.ts)
    const holo = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
      fog: false,
    });
    holo.colorNode = texture(tex.signs).rgb.mul(1.7).mul(airClear());
    const screen = new THREE.MeshBasicMaterial({
      map: tex.signs,
      color: new THREE.Color().setScalar(1.35),
    });
    return { facade, holo, screen };
  }, [tex]);

  useEffect(
    () => () => {
      facadeGeos.forEach((g) => g.dispose());
      holoGeo.dispose();
      screenGeo.dispose();
    },
    [facadeGeos, holoGeo, screenGeo],
  );

  // the banners' light on the street (road/sheen.ts)
  useEffect(() => {
    if (!roadDeck()) return;
    const geo = flipRound(holoGeo);
    const mat = hungMaterial(texture(tex.signs).rgb.mul(1.7) as unknown as THREE.Node<"vec3">, true, THREE.DoubleSide);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    const down = sheen.city.keep(mesh);
    return () => {
      down();
      geo.dispose();
      mat.dispose();
    };
  }, [holoGeo, tex]);

  return (
    <group>
      {facadeGeos.map((g, i) => (
        <mesh key={i} geometry={g} material={materials.facade[i]} />
      ))}
      <mesh geometry={screenGeo} material={materials.screen} />
      <mesh geometry={holoGeo} material={materials.holo} renderOrder={2} />
    </group>
  );
}
