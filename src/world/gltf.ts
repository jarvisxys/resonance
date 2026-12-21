import type { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

// Every model in public/models is Meshopt-compressed (scripts/compress-models.mjs).
// Pass this as useLoader's third argument wherever a GLB is loaded:
//   useLoader(GLTFLoader, url, withMeshopt)
export const withMeshopt = (loader: GLTFLoader) => {
  loader.setMeshoptDecoder(MeshoptDecoder);
};
