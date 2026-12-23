// Compress the Blender exports into public/models with Meshopt.
//
//   npm run compress-models                      # every .glb in the export folder
//   npm run compress-models -- probe.glb         # just these
//   npm run compress-models -- --from <dir> --to <dir>
//   npm run compress-models -- holo-myth.glb --resample --keep-anims a,b,c --no-normals
//
// Options for animated models (the hologram figures):
//   --resample            drop keyframes that a straight interpolation already gives (near lossless)
//   --keep-anims a,b      ship only these clips (the rest stay in the export / FBX sources)
//   --no-normals          drop vertex normals (point-cloud figures never read them)
//   --drop-tracks <re>    drop animation channels whose bone name matches (e.g. fingers)
//
// Exports come from D:\RESONANCE_assets\blender\export (the .blend sources sit beside it in
// source\). Re-export from Blender there, then run this.
//
// Geometry is compressed WITHOUT quantization on purpose: quantizing rewrites every mesh
// node's position and scale, and the code animates and reads named nodes (synth keys pivot
// about their origin, props are repositioned by name). So nodes stay exactly as exported;
// only the vertex and index buffers are reordered and Meshopt-compressed (lossless).
// The site decodes them with three's MeshoptDecoder (src/world/gltf.ts).

import { readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { prune, reorder, resample } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const FROM = opt("--from", "D:/RESONANCE_assets/blender/export");
const KEEP = opt("--keep-anims", "");
const RESAMPLE = flag("--resample");
const NO_NORMALS = flag("--no-normals");
const DROP = opt("--drop-tracks", "");
const TO = opt("--to", "public/models");
const files = args.length ? args : readdirSync(FROM).filter((f) => f.endsWith(".glb"));

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
for (const f of files) {
  const src = join(FROM, basename(f));
  const out = join(TO, basename(f));
  const doc = await io.read(src);
  const root = doc.getRoot();
  if (KEEP) {
    const keep = new Set(KEEP.split(","));
    for (const a of root.listAnimations()) if (!keep.has(a.getName())) a.dispose();
    const missing = [...keep].filter((n) => !root.listAnimations().some((a) => a.getName() === n));
    if (missing.length) console.warn(`  ${basename(f)}: no clip named ${missing.join(", ")}`);
  }
  if (DROP) {
    const re = new RegExp(DROP);
    for (const a of root.listAnimations())
      for (const c of a.listChannels()) {
        if (!re.test(c.getTargetNode()?.getName() ?? "")) continue;
        c.getSampler()?.dispose();
        c.dispose();
      }
  }
  if (NO_NORMALS) for (const m of root.listMeshes()) for (const p of m.listPrimitives()) p.setAttribute("NORMAL", null);
  if (RESAMPLE) await doc.transform(resample());
  // joints and other leaves stay: the code finds bones by name
  if (KEEP || NO_NORMALS || RESAMPLE || DROP) await doc.transform(prune({ keepLeaves: true }));
  // vertex cache / fetch order: smaller after compression, faster to draw
  await doc.transform(reorder({ encoder: MeshoptEncoder }));
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(out, doc);
  console.log(`${basename(f).padEnd(22)} ${kb(statSync(src).size).padStart(8)} -> ${kb(statSync(out).size).padStart(8)}`);
}
