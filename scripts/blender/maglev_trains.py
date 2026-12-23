"""
RESONANCE Loop line trains, built by script so every dimension stays editable.

Run inside Blender (MCP or the Text Editor):
    exec(open(r"D:/RESONANCE/scripts/blender/maglev_trains.py", encoding="utf-8").read())
    build_all()

Makes two variants, each a 3-car set (head, mid, tail):
  ceramic  white ceramic capsule, dark tinted window band, cyan belt line
  glass    white chassis with a clear glass upper body on white ribs, lit inside

Saves D:/RESONANCE_assets/blender/source/maglev_trains.blend and exports
D:/RESONANCE_assets/blender/export/maglev-<variant>.glb (then run
`npm run compress-models -- maglev-<variant>.glb`).

Frame: +X = forward (direction of travel), +Y = across, +Z = up, origin = centre of the
car floor. The code (src/world/maglev/Train.tsx) places each car on the ring by name
("head", "mid", "tail") and slides every node named door*, by its `slide` property
(+1 / -1 along X). Materials are matched by name and replaced in code, so only their
names and rough colours matter here.
"""

import math
import bpy
import bmesh
from mathutils import Vector

# ---------------------------------------------------------------- dimensions (metres)

CAR_LEN = 12.0          # must match TRAIN.carLen in line.ts
GAP_HALF = 0.45         # half the gap between cars, filled by the gangway bellows
NOSE_LEN = 4.6          # length of the tapered nose on the head and tail cars
HALF_W = 1.66           # half the body width at the floor
LEAN = 0.05             # tumblehome: the side wall leans in this much per metre of height
BOTTOM = -0.30          # underside of the body (floor is z = 0)
ROOF_SPRING = 2.52      # where the side wall turns into the roof
ROOF_TOP = 3.38
SKIRT = {"y": 1.62, "bottom": -1.05, "t": 0.06}   # wraps the guideway's top flanks
DOOR = {"w": 1.5, "top": 2.42, "slide": 1.5}
GANGWAY = {"w": 1.36, "top": 2.2}   # walk-through opening in each flat car end (matches GANGWAY in decks.ts)

# height bands on the side wall (bottom, top) -> role
BANDS = [
    (-9.0, -0.05, "under"),
    (-0.05, 0.62, "lower"),
    (0.62, 0.72, "line"),
    (0.72, 1.05, "belt"),
    (1.05, 1.12, "wtrim"),
    (1.12, 2.45, "win"),
    (2.45, 2.52, "wtrim"),
    (2.52, 9.0, "roof"),
]

# door centres (x) and slide direction, per car
DOORS = {
    "head": [(-4.3, -1), (-1.0, -1)],
    "mid": [(-3.0, -1), (3.0, 1)],
    "tail": [(4.3, 1), (1.0, 1)],
}
MULLION_EVERY = 1.65
WINDSCREEN = (0.1, 0.66)  # nose range (0 = where the nose starts, 1 = tip) the windscreen covers
MULLION_HALF = 0.07
RIB_EVERY = 1.5          # glass variant

PALETTE = {
    "ceramic": ((0.93, 0.92, 0.89, 1), 0.0),
    "trim": ((0.06, 0.065, 0.075, 1), 0.0),
    "glass": ((0.03, 0.05, 0.07, 0.62), 0.0),
    "glass_clear": ((0.6, 0.85, 0.95, 0.16), 0.0),
    "rib": ((0.95, 0.95, 0.93, 1), 0.0),
    "glow_cyan": ((0.435, 0.89, 0.95, 1), 6.0),
    "glow_white": ((0.9, 0.93, 1.0, 1), 8.0),
    "glow_red": ((1.0, 0.12, 0.08, 1), 6.0),
    "mag": ((0.435, 0.89, 0.95, 1), 5.0),
    "interior": ((0.09, 0.095, 0.11, 1), 0.0),
    "seat": ((0.22, 0.23, 0.26, 1), 0.0),
    "cabin_light": ((1.0, 0.96, 0.9, 1), 5.0),
    "bellows": ((0.035, 0.037, 0.045, 1), 0.0),
}

SOURCE = r"D:/RESONANCE_assets/blender/source/maglev_trains.blend"
EXPORT = r"D:/RESONANCE_assets/blender/export/maglev-{}.glb"


# ---------------------------------------------------------------- helpers

def mat(name):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    col, strength = PALETTE[name]
    bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = col
    bsdf.inputs["Roughness"].default_value = 0.08 if "glass" in name else 0.38
    if col[3] < 1:
        bsdf.inputs["Alpha"].default_value = col[3]
        try:
            m.surface_render_method = "BLENDED"
        except Exception:
            m.blend_method = "BLEND"
    if strength:
        bsdf.inputs["Emission Color"].default_value = col
        bsdf.inputs["Emission Strength"].default_value = strength
    m.use_backface_culling = False
    return m


def wall_y(z):
    return HALF_W - LEAN * max(0.0, z)


def half_profile():
    """(y, z) from the bottom centre up the right side and over to the top centre."""
    pts = [(0.0, BOTTOM), (1.0, BOTTOM), (1.42, BOTTOM + 0.035), (1.6, -0.18), (wall_y(-0.05), -0.05)]
    for z in (0.2, 0.62, 0.72, 1.05, 1.12, 1.6, 2.0, 2.45, ROOF_SPRING):
        pts.append((wall_y(z), z))
    a = wall_y(ROOF_SPRING)
    b = ROOF_TOP - ROOF_SPRING
    n = 2.6
    steps = 10
    for i in range(1, steps + 1):
        t = (i / steps) * math.pi / 2
        y = a * math.cos(t) ** (2 / n)
        z = ROOF_SPRING + b * math.sin(t) ** (2 / n)
        pts.append((y, z))
    pts[-1] = (0.0, ROOF_TOP)
    return pts


def full_profile():
    h = half_profile()
    left = [(-y, z) for (y, z) in reversed(h[1:-1])]
    return h + left  # closed loop, anticlockwise seen from +X


def band_of(z):
    for lo, hi, name in BANDS:
        if lo <= z < hi:
            return name
    return "roof"


def nose_u(x, kind):
    """0 on the straight body, rising to 1 at the nose tip."""
    if kind == "head":
        x0 = CAR_LEN / 2 - NOSE_LEN
        return max(0.0, (x - x0) / NOSE_LEN)
    if kind == "tail":
        x0 = -CAR_LEN / 2 + NOSE_LEN
        return max(0.0, (x0 - x) / NOSE_LEN)
    return 0.0


def shape(y, z, u):
    """Nose taper: the roof drops toward a low rounded tip, the sides pull in."""
    if u <= 0:
        return y, z
    sh = 1 - 0.8 * u ** 1.7
    sw = (1 - u ** 2.4) ** 0.5 * 0.985 + 0.015
    # pull the upper body in more than the skirt line, so the nose reads as a wedge
    zz = BOTTOM + (z - BOTTOM) * sh
    taper_top = 1 - 0.18 * u * max(0.0, (z - 0.6) / (ROOF_TOP - 0.6))
    return y * sw * taper_top, zz


def stations(kind):
    """X positions of the loft rings: fine on the nose, plus every band edge we need."""
    xs = set()
    x0, x1 = -CAR_LEN / 2, CAR_LEN / 2
    n = 48
    for i in range(n + 1):
        xs.add(round(x0 + (x1 - x0) * i / n, 4))
    # extra rings on the nose
    for side in ("head", "tail"):
        if kind == side:
            for i in range(24):
                u = (i / 24) ** 0.8
                x = (CAR_LEN / 2 - NOSE_LEN + NOSE_LEN * u) if side == "head" else (-CAR_LEN / 2 + NOSE_LEN - NOSE_LEN * u)
                xs.add(round(x, 4))
    for xd, _ in DOORS[kind]:
        xs.add(round(xd - DOOR["w"] / 2, 4))
        xs.add(round(xd + DOOR["w"] / 2, 4))
    k = -20
    while k <= 20:
        xm = k * MULLION_EVERY
        for e in (-MULLION_HALF, MULLION_HALF):
            if x0 < xm + e < x1:
                xs.add(round(xm + e, 4))
        k += 1
    return sorted(xs)


def in_door(x, kind):
    return any(abs(x - xd) < DOOR["w"] / 2 - 1e-4 for xd, _ in DOORS[kind])


def on_mullion(x):
    k = round(x / MULLION_EVERY)
    return abs(x - k * MULLION_EVERY) < MULLION_HALF


def body_role(band, u, xmid, kind, variant):
    glass_upper = variant == "glass"
    if band == "under":
        return "trim"
    if WINDSCREEN[0] < u < WINDSCREEN[1] and band in ("wtrim", "win", "roof"):
        return "glass_clear" if glass_upper else "glass"  # the windscreen wraps over the nose
    if band == "line":
        if u > 0.55:
            return "glow_white" if kind == "head" else ("glow_red" if kind == "tail" else "glow_cyan")
        return "glow_cyan"
    if band == "lower":
        return "ceramic"
    if glass_upper:
        if band == "roof" or band in ("belt", "wtrim", "win"):
            return "glass_clear" if band != "belt" else "ceramic"
    if band == "belt":
        return "ceramic"
    if band == "wtrim":
        return "trim"
    if band == "win":
        if u > 0.08:
            return "glass"  # windscreen wraps the nose
        return "trim" if on_mullion(xmid) else "glass"
    return "ceramic"


# ---------------------------------------------------------------- body

def loft(kind, variant, name):
    prof = full_profile()
    m = len(prof)
    xs = stations(kind)
    bm = bmesh.new()
    rings = []
    for x in xs:
        u = nose_u(x, kind)
        ring = []
        for (y, z) in prof:
            yy, zz = shape(y, z, min(u, 1.0))
            ring.append(bm.verts.new((x, yy, zz)))
        rings.append(ring)
    roles = {}
    names = []
    for i in range(len(xs) - 1):
        xmid = (xs[i] + xs[i + 1]) / 2
        u = nose_u(xmid, kind)
        for j in range(m):
            j2 = (j + 1) % m
            zmid = (prof[j][1] + prof[j2][1]) / 2
            band = band_of(zmid)
            side_wall = band in ("lower", "line", "belt", "wtrim", "win") and zmid < DOOR["top"]
            if side_wall and in_door(xmid, kind):
                continue  # door opening: the door panel covers it
            f = bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][j2], rings[i][j2]))
            role = body_role(band, u, xmid, kind, variant)
            if role not in roles:
                roles[role] = len(names)
                names.append(role)
            f.material_index = roles[role]
    # caps: flat end (gangway side) and the nose tip. A flat end is a frame round the
    # gangway doorway: each profile point is joined to its radial projection on the opening.
    for end in (0, len(xs) - 1):
        tip = nose_u(xs[end], kind) > 0.99
        if not tip:
            ring = rings[end]
            cz = GANGWAY["top"] / 2
            hw, hh = GANGWAY["w"] / 2, GANGWAY["top"] / 2
            inner = []
            for (y, z) in prof:
                dy, dz = y, z - cz
                t = min(hw / abs(dy) if abs(dy) > 1e-6 else 1e9, hh / abs(dz) if abs(dz) > 1e-6 else 1e9)
                inner.append(bm.verts.new((xs[end], dy * t, cz + dz * t)))
            if "trim" not in roles:
                roles["trim"] = len(names)
                names.append("trim")
            for j in range(m):
                j2 = (j + 1) % m
                q = (ring[j], ring[j2], inner[j2], inner[j])
                try:
                    f = bm.faces.new(q if end == len(xs) - 1 else tuple(reversed(q)))
                except ValueError:
                    continue
                f.material_index = roles["trim"]
            continue
        try:
            f = bm.faces.new(list(reversed(rings[end])) if end == 0 else rings[end])
        except ValueError:
            continue
        role = "ceramic" if tip else "trim"
        if role not in roles:
            roles[role] = len(names)
            names.append(role)
        f.material_index = roles[role]
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)  # the collapsed tip ring
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for r in names:
        me.materials.append(mat(r))
    ob = bpy.data.objects.new(name, me)
    for p in me.polygons:
        p.use_smooth = True
    return ob


def door_panel(kind, variant, xd, side, slide, idx):
    """A plug door: the same surface as the wall it fills, 2 cm proud, with lit edges."""
    prof = half_profile()
    seg = [(y, z) for (y, z) in prof if -0.05 <= z <= DOOR["top"] + 1e-4]
    bm = bmesh.new()
    xs = [xd - DOOR["w"] / 2, xd - DOOR["w"] / 2 + 0.05, xd + DOOR["w"] / 2 - 0.05, xd + DOOR["w"] / 2]
    rings = [[bm.verts.new((x, side * (y + 0.02), z)) for (y, z) in seg] for x in xs]
    roles, names = {}, []
    for i in range(3):
        for j in range(len(seg) - 1):
            zmid = (seg[j][1] + seg[j + 1][1]) / 2
            band = band_of(zmid)
            if i != 1:
                role = "trim"  # door seams
            else:
                role = body_role(band, 0, xd, kind, variant)
                if role == "trim" and band == "win":
                    role = "glass"
            vs = (rings[i][j], rings[i + 1][j], rings[i + 1][j + 1], rings[i][j + 1])
            f = bm.faces.new(vs if side > 0 else tuple(reversed(vs)))
            if role not in roles:
                roles[role] = len(names)
                names.append(role)
            f.material_index = roles[role]
    me = bpy.data.meshes.new(f"door_{kind}_{idx}")
    bm.to_mesh(me)
    bm.free()
    for r in names:
        me.materials.append(mat(r))
    ob = bpy.data.objects.new(f"door_{kind}_{idx}", me)
    ob["slide"] = slide
    ob["side"] = side
    return ob


def box(name, center, size, role):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2])) + Vector(center)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat(role))
    return bpy.data.objects.new(name, me)


def merge(objs, name):
    """Joins helper objects into one mesh object (keeps materials)."""
    ctx = bpy.context
    for o in objs:
        ctx.scene.collection.objects.link(o)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    ctx.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ob = ctx.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    ctx.scene.collection.objects.unlink(ob)
    return ob


def skirts(kind):
    parts = []
    x0, x1 = -CAR_LEN / 2 + 0.2, CAR_LEN / 2 - 0.2
    if kind == "head":
        x1 = CAR_LEN / 2 - NOSE_LEN + 0.6
    if kind == "tail":
        x0 = -CAR_LEN / 2 + NOSE_LEN - 0.6
    L = x1 - x0
    cx = (x0 + x1) / 2
    h = BOTTOM - SKIRT["bottom"]
    for side in (-1, 1):
        parts.append(box(f"skirt{side}", (cx, side * SKIRT["y"], SKIRT["bottom"] + h / 2), (L, SKIRT["t"], h), "trim"))
        # magnetic glow on the inside of the skirt's foot, facing the guideway
        parts.append(box(f"mag{side}", (cx, side * (SKIRT["y"] - SKIRT["t"] / 2 - 0.004), SKIRT["bottom"] + 0.09), (L - 0.4, 0.008, 0.07), "mag"))
    return parts


def interior(kind):
    parts = []
    x0, x1 = -CAR_LEN / 2 + 0.3, CAR_LEN / 2 - 0.3
    if kind == "head":
        x1 = CAR_LEN / 2 - NOSE_LEN + 1.2
    if kind == "tail":
        x0 = -CAR_LEN / 2 + NOSE_LEN - 1.2
    L = x1 - x0
    cx = (x0 + x1) / 2
    parts.append(box("floor", (cx, 0, 0.0), (L, 3.0, 0.04), "interior"))
    parts.append(box("floorline", (cx, 0, 0.025), (L - 0.4, 0.06, 0.01), "glow_cyan"))
    for y in (-0.62, 0.62):
        parts.append(box(f"ceil{y}", (cx, y, 3.0), (L - 0.6, 0.12, 0.03), "cabin_light"))
    # bench seats along both walls, broken at the doors
    doors = [xd for xd, _ in DOORS[kind]]
    edges = sorted([x0 + 0.3] + [d - DOOR["w"] / 2 - 0.2 for d in doors] + [d + DOOR["w"] / 2 + 0.2 for d in doors] + [x1 - 0.3])
    for a, b in zip(edges[0::2], edges[1::2]):
        if b - a < 0.8:
            continue
        for side in (-1, 1):
            parts.append(box("seat", ((a + b) / 2, side * 1.22, 0.42), (b - a, 0.5, 0.1), "seat"))
            parts.append(box("back", ((a + b) / 2, side * 1.44, 0.78), (b - a, 0.08, 0.7), "seat"))
    return parts


def bellows(x_end):
    """Gangway between cars: a dark, slightly smaller tube filling half the gap."""
    bm = bmesh.new()
    prof = full_profile()
    sx = x_end + (GAP_HALF if x_end > 0 else -GAP_HALF)
    ra = [bm.verts.new((x_end, y * 0.82, 0.1 + (z - 0.1) * 0.84)) for (y, z) in prof]
    rb = [bm.verts.new((sx, y * 0.82, 0.1 + (z - 0.1) * 0.84)) for (y, z) in prof]
    m = len(prof)
    for j in range(m):
        j2 = (j + 1) % m
        vs = (ra[j], rb[j], rb[j2], ra[j2])
        bm.faces.new(vs if x_end > 0 else tuple(reversed(vs)))
    me = bpy.data.meshes.new("bellows")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat("bellows"))
    tube = bpy.data.objects.new("bellows", me)
    # walk-through: a floor plate across this half of the gap, and a lit frame round the doorway
    side = 1 if x_end > 0 else -1
    pieces = [tube, box("gangfloor", (x_end + side * (GAP_HALF - 0.32) / 2, 0, 0.0), (GAP_HALF + 0.34, GANGWAY["w"], 0.04), "interior")]
    for dx in (-0.012, 0.012):
        x = x_end + dx
        pieces.append(box("gframe", (x, 0, GANGWAY["top"] + 0.03), (0.01, GANGWAY["w"] + 0.08, 0.04), "glow_cyan"))
        for sy in (-1, 1):
            pieces.append(box("gframe", (x, sy * (GANGWAY["w"] / 2 + 0.02), GANGWAY["top"] / 2), (0.01, 0.04, GANGWAY["top"]), "glow_cyan"))
    return pieces


def ribs(kind):
    """Glass variant: white ribs over the glass upper body, each with a thin cyan line."""
    parts = []
    prof = [p for p in full_profile() if p[1] >= 0.72 - 1e-4]
    k = -10
    while k <= 10:
        x = k * RIB_EVERY
        k += 1
        if abs(x) > CAR_LEN / 2 - 0.3 or in_door(x, kind) or nose_u(x, kind) > 0.85:
            continue
        u = nose_u(x, kind)
        bm = bmesh.new()
        rings = []
        for dx in (-0.06, 0.06):
            ring = []
            for (y, z) in prof:
                yy, zz = shape(y * 1.012, 0.72 + (z - 0.72) * 1.01, u)
                ring.append(bm.verts.new((x + dx, yy, zz)))
            rings.append(ring)
        # the profile is ordered round the outside; order the two rings so normals face out
        for j in range(len(prof) - 1):
            if abs(prof[j][1] - prof[j + 1][1]) < 1e-6 and prof[j][1] < 0.73:
                continue
            bm.faces.new((rings[0][j], rings[1][j], rings[1][j + 1], rings[0][j + 1]))
        me = bpy.data.meshes.new("rib")
        bm.to_mesh(me)
        bm.free()
        me.materials.append(mat("rib"))
        parts.append(bpy.data.objects.new("rib", me))
    return parts


# ---------------------------------------------------------------- assembly

def build_car(kind, variant):
    body = loft(kind, variant, f"{kind}_body")
    pieces = [body] + skirts(kind) + interior(kind)
    # gangways on the flat ends: the head's rear, the tail's front, both ends of the mid car
    if kind in ("mid", "head"):
        pieces += bellows(-CAR_LEN / 2)
    if kind in ("mid", "tail"):
        pieces += bellows(CAR_LEN / 2)
    # door lamps: short light bars in the window trim above each door (fixed to the body)
    for xd, _ in DOORS[kind]:
        for side in (-1, 1):
            pieces.append(box("lamp", (xd, side * (wall_y(2.49) + 0.012), 2.485), (0.84, 0.012, 0.035), "glow_white"))
    if variant == "glass":
        pieces += ribs(kind)
    car = merge(pieces, kind)
    doors = []
    idx = 0
    for xd, slide in DOORS[kind]:
        for side in (-1, 1):
            d = door_panel(kind, variant, xd, side, slide, idx)
            d.parent = car
            doors.append(d)
            idx += 1
    return car, doors


def build(variant):
    coll = bpy.data.collections.get(f"maglev_{variant}")
    if coll:
        for o in list(coll.objects):
            bpy.data.objects.remove(o, do_unlink=True)
    else:
        coll = bpy.data.collections.new(f"maglev_{variant}")
        bpy.context.scene.collection.children.link(coll)
    offset = {"head": CAR_LEN + 2 * GAP_HALF, "mid": 0.0, "tail": -(CAR_LEN + 2 * GAP_HALF)}
    roots = []
    for kind in ("head", "mid", "tail"):
        car, doors = build_car(kind, variant)
        coll.objects.link(car)
        for d in doors:
            coll.objects.link(d)
        car.location.x = offset[kind]
        roots.append(car)
    return coll, roots


def export(variant, coll):
    bpy.ops.object.select_all(action="DESELECT")
    saved = {}
    for o in coll.objects:
        o.select_set(True)
        if o.parent is None:
            saved[o.name] = o.location.x
            o.location.x = 0.0  # export each car at the origin; the code places it
    bpy.ops.export_scene.gltf(
        filepath=EXPORT.format(variant),
        export_format="GLB",
        use_selection=True,
        export_extras=True,
        export_apply=True,
        export_yup=True,
    )
    for name, x in saved.items():
        bpy.data.objects[name].location.x = x


def build_all(save=True, do_export=True):
    out = {}
    for i, variant in enumerate(("ceramic", "glass")):
        coll, roots = build(variant)
        if do_export:
            export(variant, coll)
        # lay the two sets side by side for comparing in Blender
        for r in roots:
            r.location.y = i * 6.0
        out[variant] = [r.name for r in roots]
    if save:
        bpy.ops.wm.save_as_mainfile(filepath=SOURCE, copy=True)
    return out
