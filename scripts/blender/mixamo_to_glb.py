"""Pack Mixamo FBX downloads into one GLB: the skinned character plus every clip.

Run headless with Blender 4.5:

  blender -b --factory-startup -P scripts/blender/mixamo_to_glb.py -- <skin.fbx> <out.glb> <clip.fbx> ...

- <skin.fbx> is the download "With Skin"; its own animation becomes the first clip.
- Each <clip.fbx> ("Without Skin") contributes its action. Clips are named after their
  file ("Hip Hop Dancing (2).fbx" -> "hip-hop-dancing-2"); byte-identical duplicates skip.
- Materials and textures are dropped: the site only needs the body's shape and skin
  weights (the holograms sample points on it), which keeps the file small.
- All meshes are joined into one, so the site gets a single SkinnedMesh.

Used for the hero holograms (src/world/holo/PointCloudHologram.ts). Re-run after
downloading new clips, then `npm run compress-models -- <name>.glb`.
"""

import hashlib
import os
import re
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1 :]
skin_fbx, out_glb, *clip_fbx = argv


def slug(path):
    name = os.path.splitext(os.path.basename(path))[0].lower()
    name = re.sub(r"\((\d+)\)", r"\1", name)
    return re.sub(r"[^a-z0-9]+", "-", name).strip("-")


def digest(path):
    with open(path, "rb") as f:
        return hashlib.md5(f.read()).hexdigest()


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

bpy.ops.import_scene.fbx(filepath=skin_fbx)
arm = next(o for o in scene.objects if o.type == "ARMATURE")
meshes = [o for o in scene.objects if o.type == "MESH"]

actions = []
seen = {digest(skin_fbx)}
if arm.animation_data and arm.animation_data.action:
    a = arm.animation_data.action
    a.name = slug(skin_fbx)
    actions.append(a)

for path in clip_fbx:
    h = digest(path)
    if h in seen:
        print(f"skip duplicate {os.path.basename(path)}")
        continue
    seen.add(h)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    src = next((o for o in new if o.type == "ARMATURE"), None)
    if src and src.animation_data and src.animation_data.action:
        a = src.animation_data.action
        a.name = slug(path)
        a.use_fake_user = True
        actions.append(a)
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)

# every clip becomes its own NLA track, which the glTF exporter writes as one animation
ad = arm.animation_data or arm.animation_data_create()
ad.action = None
for a in actions:
    a.use_fake_user = True
    track = ad.nla_tracks.new()
    track.name = a.name
    strip = track.strips.new(a.name, int(a.frame_range[0]), a)
    if hasattr(strip, "action_slot") and a.slots:
        strip.action_slot = a.slots[0]
    track.mute = False

# one mesh, no materials
for m in meshes:
    m.data.materials.clear()
bpy.ops.object.select_all(action="DESELECT")
for m in meshes:
    m.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
body = bpy.context.view_layer.objects.active
body.name = "body"

print(f"body: {len(body.data.vertices)} verts, {len(body.data.polygons)} faces")
print("clips:", [a.name for a in actions])

bpy.ops.export_scene.gltf(
    filepath=out_glb,
    export_format="GLB",
    export_animations=True,
    export_animation_mode="NLA_TRACKS",
    export_materials="NONE",
    export_texcoords=False,
    export_normals=True,
    export_morph=False,
    export_skins=True,
    export_yup=True,
    export_frame_step=1,
)
print("wrote", out_glb)
