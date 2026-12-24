"""The Watcher: a hero hologram figure built entirely in Blender (idea #16, option C).

A tall hooded figure in a long robe, his face lost in the hood but for two eyes of
light. A halo ring with ten beads (the ring city's ten districts) turns behind his head
and a thinner ring orbits it. In his left hand he keeps a small star; the hologram
builds itself outward from that star. His motion is slow and deliberate:

  watcher-sign    he lifts his head and raises his right arm to point at the sky (where
                  the comet will cross), holds, glances at you, lowers it
  watcher-offer   he holds the star out toward you, palm up, and it swells and pulses
  watcher-still   he raises the star between his palms to his face, and lowers it

Everything here is code, so any part can be changed and rebuilt:
  - the body: the measurements in BODY and the part builders (robe, mantle, hood,
    sleeves, hands, eyes, star, halo, sigil)
  - the motion: the key poses in CLIPS (wrist targets, hand directions, finger presets,
    where he looks), sampled with smooth curves and solved with two-bone IK every frame

Run inside Blender 4.5 (the MCP session, or headless):

  blender -b --factory-startup -P scripts/blender/holo_watcher.py
  # or, in a running Blender:  import runpy; runpy.run_path(r"D:\\RESONANCE\\scripts\\blender\\holo_watcher.py")

It writes D:\\RESONANCE_assets\\blender\\source\\holo_watcher.blend and
D:\\RESONANCE_assets\\blender\\export\\holo-watcher.glb. Then, from the repo:

  npm run compress-models -- holo-watcher.glb --resample --no-normals

Blender axes: Z up, the figure faces -Y, his left hand is +X (the Mixamo layout, so the
site's point-cloud engine reads it like the other figures). Units are metres for a 1.95 m
figure; the site scales it up to the stage.
"""

import math
import os

import bmesh  # noqa: F401  (kept for quick edits in the Blender console)
import bpy
from mathutils import Matrix, Quaternion, Vector

SOURCE = r"D:\RESONANCE_assets\blender\source\holo_watcher.blend"
EXPORT = r"D:\RESONANCE_assets\blender\export\holo-watcher.glb"
FPS = 24
KEY_STEP = 2  # frames between sampled keys

V = Vector
UP = V((0, 0, 1))
FRONT = V((0, -1, 0))


def smooth(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a))) if b != a else (1.0 if x >= b else 0.0)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def orth(v, axis):
    """v with its component along `axis` removed, normalised."""
    a = axis.normalized()
    w = v - a * v.dot(a)
    return w.normalized() if w.length > 1e-6 else w


def aim(y, zhint):
    """Rotation whose Y axis is `y` and Z axis leans toward `zhint` (columns X, Y, Z)."""
    Y = y.normalized()
    X = Y.cross(zhint)
    if X.length < 1e-6:
        X = Y.cross(V((0.0001, 1, 0.0002)))
    X.normalize()
    Z = X.cross(Y)
    return Matrix((X, Y, Z)).transposed()


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-12)))
    return (p - (a + ab * t)).length


# ====================================================================== the skeleton

BODY = {
    "shoulder_x": 0.20,  # shoulder joints, either side (a broad, male frame)
    "shoulder_z": 1.44,
    "upper_arm": 0.293,
    "forearm": 0.26,
    "palm": 0.088,
}

HAND = {
    # finger: (offset across the palm toward the index side, knuckle stagger, segment lengths, radius)
    "Index": (0.030, -0.004, (0.042, 0.026, 0.020), 0.0098),
    "Middle": (0.010, 0.0, (0.046, 0.029, 0.021), 0.0100),
    "Ring": (-0.011, -0.003, (0.043, 0.027, 0.020), 0.0094),
    "Pinky": (-0.030, -0.013, (0.034, 0.021, 0.017), 0.0082),
}
THUMB = {"segs": (0.040, 0.032, 0.026), "r": 0.0115}


def hand_frame(side):
    """Bind-pose hand: wrist, finger direction f, back-of-hand normal n, index-side w."""
    sx = 1 if side == "Left" else -1
    wrist = V((0.335 * sx, -0.005, 0.815 + BODY["palm"]))  # the hand bone's head
    f = V((0.015 * sx, -0.005, -1)).normalized()
    n = V((sx, 0, 0))  # dorsal: away from the thigh
    n = orth(n, f)
    w = (f.cross(n)) * sx  # the index side, at the front on both hands
    return wrist, f, n, w


def finger_points(side):
    """Bone joints for every finger and the thumb, in the bind pose."""
    wrist, f, n, w = hand_frame(side)
    out = {}
    for name, (off, stag, segs, _r) in HAND.items():
        p = wrist + f * (BODY["palm"] + stag) + w * off
        pts = [p.copy()]
        for L in segs:
            p = p + f * L
            pts.append(p.copy())
        out[name] = pts
    t0 = wrist + f * 0.022 + w * 0.028 - n * 0.012
    td = (f * 0.55 + w * 0.75 - n * 0.35).normalized()
    pts = [t0.copy()]
    p = t0
    for L in THUMB["segs"]:
        p = p + td * L
        pts.append(p.copy())
    out["Thumb"] = pts
    return out, td


def skeleton():
    """(name, head, tail, parent, z-hint, deform) for every bone."""
    B = []
    add = lambda *a: B.append(a)  # noqa: E731
    fz = FRONT
    add("Hips", V((0, 0, 0.98)), V((0, 0, 1.08)), None, fz, True)
    add("Spine", V((0, 0, 1.08)), V((0, 0, 1.20)), "Hips", fz, True)
    add("Spine1", V((0, 0, 1.20)), V((0, 0, 1.32)), "Spine", fz, True)
    add("Spine2", V((0, 0, 1.32)), V((0, 0, 1.46)), "Spine1", fz, True)
    add("Neck", V((0, 0, 1.46)), V((0, 0, 1.58)), "Spine2", fz, True)
    add("Head", V((0, 0, 1.58)), V((0, 0, 1.78)), "Neck", fz, True)
    add("HeadTop_End", V((0, 0, 1.78)), V((0, 0, 1.92)), "Head", fz, False)
    for sx, s in ((1, "Left"), (-1, "Right")):
        add(f"{s}Eye", V((0.034 * sx, -0.072, 1.688)), V((0.034 * sx, -0.092, 1.688)), "Head", UP, True)
    # the halo behind the head (its bone runs along the ring's axis, so it spins about Y)
    add("Halo", HALO["c"], HALO["c"] + V((0, 0.08, 0)), "Head", UP, True)
    add("Orbit", ORBIT["c"], ORBIT["c"] + ORBIT["axis"] * 0.08, "Head", FRONT, True)

    for sx, s in ((1, "Left"), (-1, "Right")):
        S = V((BODY["shoulder_x"] * sx, 0.01, BODY["shoulder_z"]))
        E = V((0.27 * sx, 0.02, 1.155))
        Wr, f, n, w = hand_frame(s)
        add(f"{s}Shoulder", V((0.03 * sx, 0, 1.43)), V((0.17 * sx, 0.005, 1.45)), "Spine2", fz, True)
        add(f"{s}Arm", S, E, f"{s}Shoulder", fz, True)
        add(f"{s}ForeArm", E, Wr, f"{s}Arm", fz, True)
        add(f"{s}Hand", Wr, Wr + f * BODY["palm"], f"{s}ForeArm", n, True)
        # the sleeve's forearm part rides on its own bone, so it can slide back when the arm rises
        add(f"{s}Sleeve", E, Wr, f"{s}ForeArm", fz, True)
        pts, td = finger_points(s)
        for name in ("Thumb", "Index", "Middle", "Ring", "Pinky"):
            p = pts[name]
            zh = (td.cross(f)) * sx if name == "Thumb" else n
            parent = f"{s}Hand"
            for k in range(3):
                bn = f"{s}Hand{name}{k + 1}"
                add(bn, p[k], p[k + 1], parent, zh, True)
                parent = bn
            add(f"{s}Hand{name}4", p[3], p[3] + (p[3] - p[2]).normalized() * 0.012, parent, zh, False)
    # the star floats off the left palm; motes circle it
    Wr, f, n, w = hand_frame("Left")
    sc = Wr + f * 0.048 - n * STAR["above"]
    add("LeftHandStar", sc, sc + f * 0.04, "LeftHand", n, True)
    add("LeftHandMote", sc, sc + (n * 0.35 + f).normalized() * 0.04, "LeftHandStar", w, True)

    # the robe's lower half sways on eight hanging chains
    for k, ang in enumerate(CLOAK["angles"]):
        nm = CLOAK["names"][k]
        prev = "Hips"
        zs = CLOAK["z"]
        for j in range(len(zs) - 1):
            h0 = robe_point(ang, zs[j], 0.0)
            h1 = robe_point(ang, zs[j + 1], 0.0)
            out = V((math.sin(ang), -math.cos(ang), 0))
            bn = f"Cloak{nm}{j + 1}"
            add(bn, h0, h1, prev, out, True)
            prev = bn
    return B


# ====================================================================== the shape

ROBE = {
    # z, half-width (x), half-depth (y)
    "profile": [
        (1.505, 0.072, 0.066),
        (1.475, 0.135, 0.095),
        (1.43, 0.205, 0.118),
        (1.38, 0.218, 0.128),
        (1.30, 0.205, 0.136),
        (1.18, 0.190, 0.126),
        (1.05, 0.180, 0.120),
        (0.98, 0.190, 0.130),
        (0.80, 0.214, 0.156),
        (0.55, 0.246, 0.192),
        (0.30, 0.282, 0.236),
        (0.02, 0.335, 0.292),
    ],
    "exp": 2.5,  # superellipse squareness of the cross-section
    "rows": 74,
    "cols": 104,
    "folds": 0.03,  # fold depth at the hem
}
CLOAK = {
    "angles": [i * math.pi / 4 for i in range(8)],
    "names": ["F", "FL", "L", "BL", "B", "BR", "R", "FR"],
    "z": [0.98, 0.66, 0.34, 0.02],
}
MANTLE = {"neck": (1.535, 0.084, 0.077), "hem_side": 1.235, "hem_back": 1.205, "hem_front": 1.31, "hem_a": 0.305, "hem_b": 0.215, "rows": 26, "cols": 104}
HOOD = {"c": V((0, 0.02, 1.69)), "r": (0.13, 0.146, 0.148), "rows": 34, "cols": 72, "peak": V((0, 0.93, 0.36)), "peak_len": 0.055, "peak_pow": 4}
HALO = {"c": V((0, 0.19, 1.735)), "R": 0.34, "r": 0.0052, "beads": 10, "bead": 0.015, "ticks": 60}
ORBIT = {"c": V((0, 0.0, 1.735)), "axis": V((0, -math.sin(math.radians(24)), math.cos(math.radians(24)))), "R": 0.255, "r": 0.0032}
STAR = {"above": 0.072, "r": 0.03}


def profile(z):
    P = ROBE["profile"]
    if z >= P[0][0]:
        return P[0][1], P[0][2]
    for (z0, a0, b0), (z1, a1, b1) in zip(P, P[1:]):
        if z1 <= z <= z0:
            t = smooth(0, 1, (z0 - z) / (z0 - z1)) * 0.35 + (z0 - z) / (z0 - z1) * 0.65
            return lerp(a0, a1, t), lerp(b0, b1, t)
    return P[-1][1], P[-1][2]


def sgnpow(x, e):
    return math.copysign(abs(x) ** e, x)


def robe_point(ang, z, fold_k=1.0):
    """A point on the robe: `ang` around the body from the front (toward +X = his left)."""
    a, b = profile(z)
    e = 2 / ROBE["exp"]
    x = a * sgnpow(math.sin(ang), e)
    y = -b * sgnpow(math.cos(ang), e)
    r = 1.0
    if fold_k:
        depth = ROBE["folds"] * smooth(1.02, 0.05, z) * fold_k
        r += depth / max(a, b) * (0.62 * math.sin(11 * ang + 0.8 + z * 1.3) + 0.38 * math.sin(17 * ang + 2.1 + z * 3.1))
        # the front seam where the robe's two panels meet
        d = math.atan2(math.sin(ang), math.cos(ang))
        r -= 0.05 * math.exp(-((d / 0.07) ** 2)) * smooth(1.0, 0.85, z)
    return V((x * r, y * r, z))


class Mesh:
    """Vertices, faces and skin weights, built part by part."""

    def __init__(self):
        self.v = []
        self.f = []
        self.w = []

    def grid(self, rows, weight, wrap=False):
        """rows: list of lists of Vectors (same length). Quads between them."""
        base = len(self.v)
        n = len(rows[0])
        for row in rows:
            for p in row:
                self.v.append(p)
                self.w.append(weight(p))
        cols = n if wrap else n - 1
        for i in range(len(rows) - 1):
            for j in range(cols):
                j1 = (j + 1) % n
                a = base + i * n + j
                b = base + i * n + j1
                c = base + (i + 1) * n + j1
                d = base + (i + 1) * n + j
                self.f.append((a, b, c, d))
        return base

    def ellipsoid(self, C, X, Y, Z, r, weight, nu=18, nv=12, e=1.0):
        rows = []
        for i in range(nv + 1):
            v = -math.pi / 2 + math.pi * i / nv
            row = []
            for j in range(nu):
                u = 2 * math.pi * j / nu
                cv = sgnpow(math.cos(v), e)
                p = C + X * (r[0] * cv * sgnpow(math.cos(u), e)) + Z * (r[2] * cv * sgnpow(math.sin(u), e)) + Y * (r[1] * sgnpow(math.sin(v), e))
                row.append(p)
            rows.append(row)
        self.grid(rows, weight, wrap=True)

    def torus(self, C, axis, R, r, weight, nu=128, nv=8):
        a = axis.normalized()
        X = orth(V((1, 0, 0)) if abs(a.x) < 0.9 else V((0, 1, 0)), a)
        Y = a.cross(X)
        rows = []
        for j in range(nu + 1):
            u = 2 * math.pi * j / nu
            radial = X * math.cos(u) + Y * math.sin(u)
            ring = []
            for k in range(nv):
                t = 2 * math.pi * k / nv
                ring.append(C + radial * (R + r * math.cos(t)) + a * (r * math.sin(t)))
            rows.append(ring)
        self.grid(rows, weight, wrap=True)

    def tube(self, pts, r, weight, nv=8):
        """A thin tube along a polyline (parallel-transported frames)."""
        if len(pts) < 2:
            return
        t0 = (pts[1] - pts[0]).normalized()
        nrm = orth(V((0, 0, 1)) if abs(t0.z) < 0.9 else V((1, 0, 0)), t0)
        rows = []
        for i, p in enumerate(pts):
            t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            nrm = orth(nrm, t)
            bin_ = t.cross(nrm)
            rr = r(i / (len(pts) - 1)) if callable(r) else r
            rows.append([p + (nrm * math.cos(2 * math.pi * k / nv) + bin_ * math.sin(2 * math.pi * k / nv)) * rr for k in range(nv)])
        self.grid(rows, weight, wrap=True)


def envelope(bones, power=6.0, scale=None):
    """Smooth weights from the nearest bone segments (top 3), for one part."""
    scale = scale or {}

    def wfn(p):
        ds = []
        for name in bones:
            a, b = SEG[name]
            d = seg_dist(p, a, b) + 0.004
            ds.append((name, scale.get(name, 1.0) / d**power))
        ds.sort(key=lambda x: -x[1])
        top = ds[:3]
        s = sum(x[1] for x in top)
        return {k: v / s for k, v in top}

    return wfn


def rigid(name):
    return lambda p: {name: 1.0}


SEG = {}  # bone name -> (head, tail), filled once the skeleton exists


def robe_weight(p):
    """Upper robe follows the spine; below the waist the eight cloak chains carry it."""
    z = p.z
    if z > 1.0:
        return envelope(["Hips", "Spine", "Spine1", "Spine2", "LeftShoulder", "RightShoulder"], power=5)(p)
    ang = math.atan2(p.x, -p.y)
    sec = []
    for k, a in enumerate(CLOAK["angles"]):
        c = math.cos(ang - a)
        if c > 0:
            sec.append((CLOAK["names"][k], c**3))
    sec.sort(key=lambda x: -x[1])
    sec = sec[:2]
    ssum = sum(x[1] for x in sec)
    zs = CLOAK["z"]
    # position down the chain: weights between the segment centres (and Hips at the top)
    mids = [(zs[j] + zs[j + 1]) / 2 for j in range(3)]
    if z >= mids[0]:
        t = smooth(mids[0], 1.0, z)
        segw = [("hips", t), (0, 1 - t)]
    elif z <= mids[2]:
        segw = [(2, 1.0)]
    else:
        j = 0 if z > mids[1] else 1
        t = (mids[j] - z) / (mids[j] - mids[j + 1])
        segw = [(j, 1 - t), (j + 1, t)]
    out = {}
    for nm, sw in sec:
        for sj, vw in segw:
            key = "Hips" if sj == "hips" else f"Cloak{nm}{sj + 1}"
            out[key] = out.get(key, 0) + sw / ssum * vw
    return out


def build_robe(M):
    rows = []
    n = ROBE["cols"]
    top, bot = ROBE["profile"][0][0], ROBE["profile"][-1][0]
    for i in range(ROBE["rows"] + 1):
        t = i / ROBE["rows"]
        z = lerp(top, bot, t**1.08)
        row = []
        for j in range(n):
            ang = 2 * math.pi * j / n
            zz = z
            if i == ROBE["rows"]:
                zz = bot + 0.016 * math.sin(5 * ang + 0.7) + 0.008 * math.sin(9 * ang)
            row.append(robe_point(ang, zz))
        rows.append(row)
    M.grid(rows, robe_weight, wrap=True)
    # hem line
    M.tube([robe_point(2 * math.pi * j / 160, bot + 0.016 * math.sin(5 * 2 * math.pi * j / 160 + 0.7) + 0.008 * math.sin(9 * 2 * math.pi * j / 160)) * 1.0 for j in range(161)], 0.004, robe_weight, nv=5)


def build_belt(M):
    z = 1.035
    pts = []
    for j in range(161):
        ang = 2 * math.pi * j / 160
        p = robe_point(ang, z, 0)
        p = p + V((p.x, p.y, 0)).normalized() * 0.007
        pts.append(p)
    M.tube(pts, 0.011, envelope(["Hips", "Spine"]), nv=8)
    # a sash end hanging at his front left, swinging with the front chains
    a0 = 0.42
    pts = [robe_point(a0 + 0.02 * k, z - 0.03 - 0.36 * (k / 12), 0) for k in range(13)]
    pts = [p + V((p.x, p.y, 0)).normalized() * 0.012 for p in pts]
    for side in (-0.022, 0.022):
        M.tube([p + V((math.cos(a0), math.sin(a0), 0)) * side * 0.5 for p in pts], lambda t: 0.006 * (1 - 0.5 * t), robe_weight, nv=6)


def build_mantle(M):
    z0, a0, b0 = MANTLE["neck"]
    rows = []
    n = MANTLE["cols"]
    for i in range(MANTLE["rows"] + 1):
        t = i / MANTLE["rows"]
        grow = 1 - (1 - t) ** 2.2
        open_half = 0.0 if t < 0.3 else 0.42 * smooth(0.3, 1.0, t)
        row = []
        for j in range(n):
            ang = open_half + (2 * math.pi - 2 * open_half) * j / (n - 1)
            # hem height around the body: lower at the back, higher in front
            c = math.cos(ang)
            hem = MANTLE["hem_side"] + (MANTLE["hem_front"] - MANTLE["hem_side"]) * max(0, c) ** 2 + (MANTLE["hem_back"] - MANTLE["hem_side"]) * max(0, -c) ** 2
            a = lerp(a0, MANTLE["hem_a"], grow)
            b = lerp(b0, MANTLE["hem_b"], grow)
            e = 2 / 2.3
            fold = 1 + 0.045 * t**2 * math.sin(13 * ang + 0.4) + 0.02 * t**2 * math.sin(23 * ang + 1.3)
            x = a * sgnpow(math.sin(ang), e) * fold
            y = -b * sgnpow(math.cos(ang), e) * fold
            z = z0 - (z0 - hem) * t**1.55
            row.append(V((x, y, z)))
        rows.append(row)
    wfn = envelope(["Spine2", "Neck", "LeftShoulder", "RightShoulder", "LeftArm", "RightArm"], power=5, scale={"LeftArm": 0.35, "RightArm": 0.35})
    M.grid(rows, wfn)
    # hem and the opening's edges
    M.tube(rows[-1], 0.0045, wfn, nv=5)
    for col in (0, n - 1):
        M.tube([rows[i][col] for i in range(len(rows)) if i / MANTLE["rows"] >= 0.3], 0.004, wfn, nv=5)
    # clasp at the throat
    M.torus(V((0, -0.083, 1.505)), V((0, -1, 0.25)), 0.019, 0.0035, rigid("Spine2"), nu=40, nv=6)
    M.ellipsoid(V((0, -0.085, 1.505)), V((1, 0, 0)), V((0, 0, 1)), V((0, -1, 0)), (0.0075, 0.0075, 0.004), rigid("Spine2"), nu=12, nv=8)


def build_hood(M):
    C = HOOD["c"]
    rx, ry, rz = HOOD["r"]
    nrows, ncols = HOOD["rows"], HOOD["cols"]
    peak = HOOD["peak"].normalized()

    def opening(vd):
        if vd > 62:
            return 0.0
        if vd > 36:
            return math.radians(40) * smooth(62, 36, vd)
        if vd > -10:
            return math.radians(lerp(40, 53, (36 - vd) / 46))
        return math.radians(lerp(53, 78, smooth(-10, -66, vd)))

    rows = []
    for i in range(nrows + 1):
        vd = lerp(90, -66, i / nrows)
        v = math.radians(vd)
        al = opening(vd)
        flare = 1 + 0.55 * smooth(-18, -66, vd)
        row = []
        for j in range(ncols):
            phi = al + (2 * math.pi - 2 * al) * j / (ncols - 1)
            d = V((math.sin(phi) * math.cos(v), -math.cos(phi) * math.cos(v), math.sin(v)))
            p = C + V((rx * d.x * flare, ry * d.y * flare, rz * d.z))
            # a peak at the back of the crown, soft folds round the back
            p += peak * (HOOD["peak_len"] * max(0.0, d.dot(peak)) ** HOOD["peak_pow"])
            # the crown sags a little, as cloth over a head does
            p.z -= 0.012 * max(0.0, d.z) ** 3
            p += V((d.x, d.y, 0)) * (0.006 * math.sin(9 * phi) * math.cos(v) * smooth(0.2, 1.0, -math.cos(phi)))
            # the brim: the opening's edge leans forward and down, shading the eyes
            edge = 1 - smooth(0, math.radians(26), abs(math.atan2(math.sin(phi - al), math.cos(phi - al))) if j < ncols / 2 else abs(math.atan2(math.sin(2 * math.pi - al - phi), math.cos(2 * math.pi - al - phi))))
            band = smooth(-15, 10, vd) * smooth(70, 40, vd)
            p += V((0, -0.034, -0.012)) * edge * band
            # the bottom falls onto the shoulders
            if vd < -30:
                p.z -= 0.05 * smooth(-30, -66, vd)
            row.append(p)
        rows.append(row)

    def hood_weight(p):
        t = smooth(1.53, 1.65, p.z)
        if t >= 0.999:
            return {"Head": 1.0}
        lo = envelope(["Neck", "Spine2"], power=4)(p)
        out = {k: v * (1 - t) for k, v in lo.items()}
        out["Head"] = out.get("Head", 0) + t
        return out

    M.grid(rows, hood_weight)
    # the rim round the opening: down one side, over the top, down the other
    rim = [rows[i][0] for i in range(nrows, -1, -1)] + [rows[i][ncols - 1] for i in range(1, nrows + 1)]
    rim = [p for k, p in enumerate(rim) if k == 0 or (p - rim[k - 1]).length > 1e-4]
    M.tube(rim, 0.0065, hood_weight, nv=6)


def build_eyes(M):
    for s in ("Left", "Right"):
        a, b = SEG[f"{s}Eye"]
        sx = 1 if s == "Left" else -1
        # almond shaped, tilted a little up at the outer corner
        X = V((1, 0, 0.22 * sx)).normalized()
        M.ellipsoid(a, X, V((0, -1, 0)), X.cross(V((0, -1, 0))) * -1, (0.012, 0.004, 0.0048), rigid(f"{s}Eye"), nu=16, nv=8)


def build_sleeve(M, s):
    sx = 1 if s == "Left" else -1
    S, E = SEG[f"{s}Arm"]
    _, Wr = SEG[f"{s}ForeArm"]
    d2 = (Wr - E).normalized()
    end = Wr + d2 * 0.035
    path = []
    nrow = 40
    for i in range(nrow + 1):
        t = i / nrow
        if t < 0.5:
            p = S.lerp(E, t / 0.5)
        else:
            p = E.lerp(end, (t - 0.5) / 0.5)
        path.append(p)
    # radius: snug at the shoulder, a bell at the cuff
    def rad(t):
        return 0.064 + 0.006 * smooth(0, 0.5, t) + 0.036 * smooth(0.62, 1.0, t) ** 1.4

    t0 = (path[1] - path[0]).normalized()
    nrm = orth(FRONT, t0)
    rows = []
    for i, p in enumerate(path):
        t = i / nrow
        tan = (path[min(i + 1, nrow)] - path[max(i - 1, 0)]).normalized()
        nrm = orth(nrm, tan)
        bn = tan.cross(nrm)
        ring = []
        for k in range(36):
            u = 2 * math.pi * k / 36
            r = rad(t) * (1 + 0.07 * math.sin(7 * u + 3 * t) * smooth(0.3, 1.0, t))
            q = p + (nrm * math.cos(u) + bn * math.sin(u)) * r
            # the bell hangs a little longer on its lower edge
            if t > 0.8:
                q += tan * (0.025 * smooth(0.8, 1.0, t) * max(0.0, -math.cos(u)))
            ring.append(q)
        rows.append(ring)

    def sleeve_weight(p):
        # by how far along the arm the point sits
        along = (p - S).dot((E - S).normalized()) / (E - S).length
        if along < 0.12:
            k = smooth(-0.05, 0.12, along)
            return {f"{s}Arm": 0.55 + 0.45 * k, f"{s}Shoulder": 0.45 * (1 - k)}
        if along < 0.85:
            return {f"{s}Arm": 1.0}
        if along < 1.12:
            k = smooth(0.85, 1.12, along)
            return {f"{s}Arm": 1 - k, f"{s}Sleeve": k}
        return {f"{s}Sleeve": 1.0}

    M.grid(rows, sleeve_weight, wrap=True)
    M.tube(rows[-1] + [rows[-1][0]], 0.0045, sleeve_weight, nv=5)
    # the forearm and wrist inside the bell
    M.tube([E.lerp(Wr, 0.55 + 0.45 * k / 8) for k in range(9)], lambda t: 0.031 - 0.006 * t, rigid(f"{s}ForeArm"), nv=12)
    _ = sx


def build_hand(M, s):
    sx = 1 if s == "Left" else -1
    wrist, f, n, w = hand_frame(s)
    pts, td = finger_points(s)
    # palm: a rounded block, a little wider at the knuckles
    M.ellipsoid(wrist + f * 0.05, w, f, n, (0.043, 0.05, 0.0155), rigid(f"{s}Hand"), nu=20, nv=14, e=0.5)
    # heel of the thumb
    M.ellipsoid(wrist + f * 0.03 + w * 0.02 - n * 0.006, w, f, n, (0.02, 0.028, 0.013), rigid(f"{s}HandThumb1"), nu=14, nv=10)
    for name, (_off, _st, segs, r) in HAND.items():
        p = pts[name]
        for k in range(3):
            a, b = p[k], p[k + 1]
            dirv = (b - a).normalized()
            rr = r * (1 - 0.09 * k)
            M.ellipsoid((a + b) / 2, orth(w, dirv), dirv, orth(n, dirv), (rr, (b - a).length / 2 + rr * 0.7, rr * 0.9), rigid(f"{s}Hand{name}{k + 1}"), nu=12, nv=8, e=0.85)
    p = pts["Thumb"]
    for k in range(3):
        a, b = p[k], p[k + 1]
        dirv = (b - a).normalized()
        rr = THUMB["r"] * (1 - 0.1 * k)
        M.ellipsoid((a + b) / 2, orth(n, dirv), dirv, orth(w, dirv), (rr, (b - a).length / 2 + rr * 0.6, rr * 0.92), rigid(f"{s}HandThumb{k + 1}"), nu=12, nv=8, e=0.85)
    _ = sx, td


def build_star(M):
    a, b = SEG["LeftHandStar"]
    Wr, f, n, w = hand_frame("Left")
    M.ellipsoid(a, w, f, n, (STAR["r"],) * 3, rigid("LeftHandStar"), nu=20, nv=14)
    # a hairline ring and three motes circling it
    M.torus(a, (n * 0.35 + f).normalized(), 0.062, 0.0018, rigid("LeftHandMote"), nu=72, nv=5)
    ax = (n * 0.35 + f).normalized()
    X = orth(w, ax)
    Y = ax.cross(X)
    for k in range(3):
        u = 2 * math.pi * k / 3
        c = a + (X * math.cos(u) + Y * math.sin(u)) * 0.062
        M.ellipsoid(c, X, Y, ax, (0.0065,) * 3, rigid("LeftHandMote"), nu=10, nv=6)


def build_halo(M):
    C, R = HALO["c"], HALO["R"]
    M.torus(C, V((0, 1, 0)), R, HALO["r"], rigid("Halo"), nu=160, nv=6)
    M.torus(C, V((0, 1, 0)), R * 0.9, HALO["r"] * 0.5, rigid("Halo"), nu=140, nv=5)
    for k in range(HALO["beads"]):
        u = 2 * math.pi * k / HALO["beads"] + math.pi / 2
        c = C + V((math.cos(u), 0, math.sin(u))) * R
        M.ellipsoid(c, V((1, 0, 0)), V((0, 0, 1)), V((0, 1, 0)), (HALO["bead"],) * 3, rigid("Halo"), nu=12, nv=8)
    # dial ticks between the two rings, as on the HUD's ring map
    for k in range(HALO["ticks"]):
        u = 2 * math.pi * k / HALO["ticks"]
        d = V((math.cos(u), 0, math.sin(u)))
        L = 0.022 if k % 6 == 0 else 0.012
        M.tube([C + d * (R * 0.9 + 0.003), C + d * (R * 0.9 + 0.003 + L)], 0.0016, rigid("Halo"), nv=4)
    M.torus(ORBIT["c"], ORBIT["axis"], ORBIT["R"], ORBIT["r"], rigid("Orbit"), nu=120, nv=5)
    u = 0.3
    ax = ORBIT["axis"]
    X = orth(V((1, 0, 0)), ax)
    Y = ax.cross(X)
    M.ellipsoid(ORBIT["c"] + (X * math.cos(u) + Y * math.sin(u)) * ORBIT["R"], X, Y, ax, (0.011,) * 3, rigid("Orbit"), nu=10, nv=6)


def build_sigil(M):
    a, b = profile(1.36)
    c = V((0, -b - 0.006, 1.36))
    M.torus(c, V((0, -1, 0.12)), 0.034, 0.0026, rigid("Spine2"), nu=64, nv=5)
    M.torus(c, V((0, -1, 0.12)), 0.019, 0.0016, rigid("Spine2"), nu=48, nv=4)
    M.ellipsoid(c, V((1, 0, 0)), V((0, 0, 1)), V((0, -1, 0)), (0.0065, 0.0065, 0.003), rigid("Spine2"), nu=12, nv=8)


# ====================================================================== the motion

FINGERS = ("Index", "Middle", "Ring", "Pinky")
PRESETS = {
    # curl per segment (degrees) for index, middle, ring, pinky, thumb; spread
    "relaxed": {"Index": (10, 16, 10), "Middle": (13, 20, 12), "Ring": (16, 23, 13), "Pinky": (20, 26, 16), "Thumb": (8, 10, 8), "spread": 3},
    "cradle": {"Index": (16, 18, 10), "Middle": (19, 22, 12), "Ring": (22, 24, 13), "Pinky": (25, 27, 15), "Thumb": (4, 6, 4), "spread": 6},
    "cover": {"Index": (22, 26, 16), "Middle": (25, 28, 17), "Ring": (27, 30, 18), "Pinky": (30, 32, 18), "Thumb": (12, 16, 10), "spread": 2},
    "point": {"Index": (0, 3, 1), "Middle": (78, 98, 60), "Ring": (84, 100, 60), "Pinky": (88, 100, 58), "Thumb": (22, 38, 22), "spread": 0},
    "open": {"Index": (2, 3, 2), "Middle": (3, 4, 2), "Ring": (4, 5, 3), "Pinky": (5, 6, 4), "Thumb": (-4, 0, 0), "spread": 11},
}


def fingers(preset):
    p = PRESETS[preset]
    out = {f: V(p[f]) for f in FINGERS + ("Thumb",)}
    out["spread"] = float(p["spread"])
    return out


def palm_centre(wrist, f, n):
    return wrist + f * 0.05


def cradle_right(lwrist, lf, gap=0.15, rf=None):
    """Where the right wrist goes so its palm hovers `gap` above the left palm (palms facing)."""
    rf = rf or V((0.52, -0.84, -0.05)).normalized()
    c = palm_centre(lwrist, lf, None) + UP * gap
    return c - rf * 0.05, rf


def P(**kw):
    """A key pose: every field has a default (the rest pose: the star held at the waist)."""
    lw = V((0.11, -0.13, 1.04))
    lf = V((-0.45, -0.88, 0.12)).normalized()
    rw, rf = cradle_right(lw, lf)
    pose = {
        "bow": 4.0,  # spine lean forward (deg)
        "twist": 0.0,  # spine turn toward his left (deg)
        "look": V((0.06, -0.52, -0.80)).normalized(),
        "lsh": 0.0,  # shoulder lift (deg)
        "rsh": 0.0,
        "L_w": lw,
        "L_f": lf,
        "L_n": V((0, 0.08, -1)),  # back of the hand: down, so the palm faces up
        "L_pole": V((1, 0.7, -0.5)),
        "L_fing": fingers("cradle"),
        "R_w": rw,
        "R_f": rf,
        "R_n": V((0, 0.0, 1)),  # back of the hand up, palm down over the star
        "R_pole": V((-1, 0.7, -0.5)),
        "R_fing": fingers("cover"),
        "star_lift": 0.0,
        "star_scale": 1.0,
        "L_slide": 0.0,  # how far each sleeve has slid back toward the elbow (m)
        "R_slide": 0.0,
    }
    pose.update(kw)
    return pose


SKY = V((-0.42, -0.50, 0.76)).normalized()  # where he points: up, toward the viewer, to his right
VIEWER = V((0, -1, -0.48)).normalized()  # down at the people in the street
REACH = BODY["upper_arm"] + BODY["forearm"]
R_SHOULDER = V((-BODY["shoulder_x"], 0.01, BODY["shoulder_z"]))
L_SHOULDER = V((BODY["shoulder_x"], 0.01, BODY["shoulder_z"]))


def point_pose(dirv, reach=0.955, **kw):
    w = R_SHOULDER + V((0, 0, 0.03)) + dirv * (REACH * reach)
    return P(
        R_w=w,
        R_f=dirv,
        R_n=orth(V((-1, 0.25, 0.3)), dirv),
        R_pole=V((-0.4, 0.5, -1)),
        R_fing=fingers("point"),
        rsh=16.0,
        R_slide=0.12,
        **kw,
    )


def half_up():
    d = (SKY + V((0, -0.3, -0.9))).normalized()
    return P(
        R_w=R_SHOULDER + d * (REACH * 0.78),
        R_f=(d + UP * 0.2).normalized(),
        R_n=orth(V((-1, 0.4, 0.2)), d),
        R_pole=V((-0.6, 0.6, -1)),
        R_fing=fingers("relaxed"),
        rsh=6.0,
        R_slide=0.06,
    )


def hang_right(open_=False):
    return dict(
        R_w=V((-0.31, -0.06, 0.985)),
        R_f=V((-0.22, -0.32, -1)).normalized(),
        R_n=V((0.1, 1, 0.2)) if open_ else V((-1, 0.2, 0)),
        R_pole=V((-1, 0.6, 0)),
        R_fing=fingers("open" if open_ else "relaxed"),
    )


OFFER_W = V((0.17, -0.45, 1.28))
OFFER_F = V((-0.18, -0.95, 0.12)).normalized()
STILL_W = V((0.085, -0.225, 1.27))  # the star held at his heart
STILL_F = V((-0.45, -0.86, 0.22)).normalized()
_still_r = cradle_right(STILL_W, STILL_F, 0.15, V((0.5, -0.8, 0.3)).normalized())
_still_r2 = cradle_right(STILL_W, STILL_F, 0.21, V((0.5, -0.8, 0.3)).normalized())

CLIPS = {
    "watcher-sign": (
        18.0,
        [
            (0.0, P()),
            (2.2, P(look=V((0.05, -0.62, -0.78)).normalized())),
            (4.4, P(bow=1.0, look=VIEWER, R_w=cradle_right(V((0.11, -0.13, 1.04)), V((-0.45, -0.88, 0.12)).normalized(), 0.2)[0])),
            (6.4, dict(half_up(), bow=-3.0, twist=-5.0, look=(SKY + VIEWER).normalized(), star_lift=0.01)),
            (8.6, point_pose(SKY, bow=-6.0, twist=-9.0, look=(SKY * 1.0 + V((0, -0.15, 0))).normalized(), star_lift=0.03, star_scale=1.15)),
            (10.6, point_pose((SKY + V((-0.03, 0.0, 0.02))).normalized(), bow=-6.5, twist=-9.0, look=(SKY + V((0.05, -0.1, 0.05))).normalized(), star_lift=0.035, star_scale=1.18)),
            (11.8, point_pose((SKY + V((-0.02, 0.0, 0.03))).normalized(), bow=-4.0, twist=-6.0, look=(VIEWER + V((-0.05, 0, 0.2))).normalized(), star_lift=0.035, star_scale=1.18)),
            (13.2, point_pose((SKY + V((-0.04, -0.01, 0.03))).normalized(), bow=-6.0, twist=-9.0, look=SKY, star_lift=0.03, star_scale=1.15)),
            (15.2, dict(half_up(), bow=-1.0, twist=-3.0, look=VIEWER, star_lift=0.01)),
            (17.0, P(bow=3.0, look=V((0.05, -0.62, -0.78)).normalized())),
            (18.0, P()),
        ],
    ),
    "watcher-offer": (
        16.0,
        [
            (0.0, P()),
            (2.6, P(bow=1.0, look=VIEWER, **hang_right())),
            (5.6, P(bow=6.0, look=(VIEWER + V((0.05, 0, -0.05))).normalized(), lsh=7.0, L_w=OFFER_W, L_f=OFFER_F, L_n=V((0, 0.1, -1)), L_pole=V((1, 0.4, -0.7)), L_fing=fingers("open"), L_slide=0.05, star_lift=0.05, star_scale=1.35, **hang_right(True))),
            (8.0, P(bow=6.5, look=(VIEWER + V((0.02, 0, -0.06))).normalized(), lsh=7.0, L_w=OFFER_W + V((0, -0.01, 0.015)), L_f=OFFER_F, L_n=V((0, 0.1, -1)), L_pole=V((1, 0.4, -0.7)), L_fing=fingers("open"), L_slide=0.05, star_lift=0.06, star_scale=1.5, **hang_right(True))),
            (10.4, P(bow=6.0, look=VIEWER, lsh=7.0, L_w=OFFER_W + V((0, 0, 0.005)), L_f=OFFER_F, L_n=V((0, 0.1, -1)), L_pole=V((1, 0.4, -0.7)), L_fing=fingers("open"), L_slide=0.05, star_lift=0.05, star_scale=1.35, **hang_right(True))),
            (13.4, P(bow=2.0, look=VIEWER, **hang_right())),
            (16.0, P()),
        ],
    ),
    "watcher-still": (
        14.0,
        [
            (0.0, P()),
            (4.0, P(bow=2.0, look=V((0.03, -0.8, -0.62)).normalized(), lsh=3.0, rsh=3.0, L_w=STILL_W, L_f=STILL_F, L_n=orth(V((0, 0.2, -1)), STILL_F), R_w=_still_r[0], R_f=_still_r[1], R_n=orth(V((0, -0.3, 1)), _still_r[1]), L_slide=0.07, R_slide=0.07, star_lift=0.02, star_scale=1.2)),
            (7.0, P(bow=1.0, look=(VIEWER + V((0, 0, 0.05))).normalized(), lsh=4.0, rsh=6.0, L_w=STILL_W + V((0, 0, 0.01)), L_f=STILL_F, L_n=orth(V((0, 0.2, -1)), STILL_F), R_w=_still_r2[0], R_f=_still_r2[1], R_n=orth(V((0, -0.3, 1)), _still_r2[1]), R_fing=fingers("open"), L_fing=fingers("open"), L_slide=0.08, R_slide=0.08, star_lift=0.05, star_scale=1.45)),
            (9.6, P(bow=2.0, look=V((0.03, -0.8, -0.62)).normalized(), lsh=3.0, rsh=3.0, L_w=STILL_W, L_f=STILL_F, L_n=orth(V((0, 0.2, -1)), STILL_F), R_w=_still_r[0], R_f=_still_r[1], R_n=orth(V((0, -0.3, 1)), _still_r[1]), L_slide=0.07, R_slide=0.07, star_lift=0.02, star_scale=1.2)),
            (12.6, P(bow=3.5)),
            (14.0, P()),
        ],
    ),
}


def pchip(ts, ys, t):
    """Monotone cubic through (ts, ys) with flat ends: smooth, no overshoot on holds."""
    n = len(ts)
    if t <= ts[0]:
        return ys[0]
    if t >= ts[-1]:
        return ys[-1]
    h = [ts[i + 1] - ts[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            w1 = 2 * h[i] + h[i - 1]
            w2 = h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    i = max(k for k in range(n - 1) if ts[k] <= t)
    s = (t - ts[i]) / h[i]
    h00 = 2 * s**3 - 3 * s**2 + 1
    h10 = s**3 - 2 * s**2 + s
    h01 = -2 * s**3 + 3 * s**2
    h11 = s**3 - s**2
    return h00 * ys[i] + h10 * h[i] * m[i] + h01 * ys[i + 1] + h11 * h[i] * m[i + 1]


def sample_pose(keys, t):
    ts = [k[0] for k in keys]
    out = {}
    for field, v0 in keys[0][1].items():
        if isinstance(v0, dict):
            sub = {}
            for kk, vv in v0.items():
                if isinstance(vv, Vector):
                    sub[kk] = V([pchip(ts, [k[1][field][kk][c] for k in keys], t) for c in range(len(vv))])
                else:
                    sub[kk] = pchip(ts, [k[1][field][kk] for k in keys], t)
            out[field] = sub
        elif isinstance(v0, Vector):
            out[field] = V([pchip(ts, [k[1][field][c] for k in keys], t) for c in range(len(v0))])
        else:
            out[field] = pchip(ts, [k[1][field] for k in keys], t)
    return out


class Solver:
    """Turns a pose (targets and angles) into each bone's local rotation, Blender's pose math."""

    def __init__(self, arm):
        self.bones = arm.data.bones
        self.rest = {b.name: b.matrix_local.copy() for b in self.bones}
        self.parent = {b.name: (b.parent.name if b.parent else None) for b in self.bones}
        self.order = []

        def walk(b):
            self.order.append(b.name)
            for c in b.children:
                walk(c)

        for b in self.bones:
            if not b.parent:
                walk(b)

    def base(self, M, name):
        p = self.parent[name]
        if not p:
            return self.rest[name].copy()
        return M[p] @ (self.rest[p].inverted() @ self.rest[name])

    def solve(self, pose, t, clip_len):
        M = {}
        L = {}
        loc = {}
        scl = {}
        breath = math.sin(2 * math.pi * t / (clip_len / max(1, round(clip_len / 4.4))))
        bow = pose["bow"]
        spine_share = {"Spine": 0.3, "Spine1": 0.35, "Spine2": 0.35}
        head_R = aim_head(pose["look"])
        arm_t = {}
        for name in self.order:
            B = self.base(M, name)
            q = Quaternion()
            if name in spine_share:
                k = spine_share[name]
                extra = 1.1 * breath if name == "Spine1" else 0.0
                q = Quaternion((0, 1, 0), math.radians(pose["twist"] * k)) @ Quaternion((1, 0, 0), math.radians(bow * k + extra))
            elif name == "Neck":
                chest = M["Spine2"].to_3x3()
                rel = (chest.inverted() @ head_R).to_quaternion()
                part = Quaternion().slerp(rel, 0.42)
                Rw = chest @ part.to_matrix()
                q = (B.to_3x3().inverted() @ Rw).to_quaternion()
            elif name == "Head":
                q = (B.to_3x3().inverted() @ head_R).to_quaternion()
            elif name.endswith("Shoulder"):
                s = "L" if name.startswith("Left") else "R"
                a, b = self.rest[name].translation, self.rest[name] @ V((0, self.bones[name].length, 0))
                d0 = B.to_3x3().inverted() @ (B.to_3x3() @ V((0, 1, 0)))  # rest direction in its own frame (= Y)
                lift = math.radians(pose[f"{s.lower()}sh"])
                dir_w = B.to_3x3() @ d0
                dir_w = (dir_w + UP * math.tan(lift)).normalized()
                q = (B.to_3x3().inverted() @ aim(dir_w, B.to_3x3() @ V((0, 0, 1)))).to_quaternion()
                _ = a, b
            elif name.endswith("Arm") and not name.endswith("ForeArm"):
                s = "L" if name.startswith("Left") else "R"
                S = B.translation.copy()
                T = pose[f"{s}_w"]
                L1 = self.bones[name].length
                L2 = self.bones[name.replace("Arm", "ForeArm")].length
                E = two_bone(S, T, L1, L2, S + pose[f"{s}_pole"])
                f = pose[f"{s}_f"].normalized()
                n = orth(pose[f"{s}_n"], f)
                arm_t[s] = (E, T, f, n)
                d1 = (E - S).normalized()
                d2 = (T - E).normalized()
                bend = d2 - d1 * d2.dot(d1)
                zh = bend.normalized() if bend.length > 0.08 else n
                if 0.03 < bend.length <= 0.08:
                    zh = bend.normalized().lerp(n, smooth(0.08, 0.03, bend.length)).normalized()
                q = (B.to_3x3().inverted() @ aim(d1, zh)).to_quaternion()
            elif name.endswith("ForeArm"):
                s = "L" if name.startswith("Left") else "R"
                E, T, f, n = arm_t[s]
                q = (B.to_3x3().inverted() @ aim(T - B.translation, n)).to_quaternion()
            elif name in ("LeftHand", "RightHand"):
                s = "L" if name.startswith("Left") else "R"
                E, T, f, n = arm_t[s]
                q = (B.to_3x3().inverted() @ aim(f, n)).to_quaternion()
            elif "Hand" in name and name[-1] in "123" and not name.endswith(("Star", "Mote")):
                s = "L" if name.startswith("Left") else "R"
                side = 1 if s == "L" else -1
                rest = name[len("LeftHand") if s == "L" else len("RightHand") :]
                finger, seg = rest[:-1], int(rest[-1]) - 1
                fg = pose[f"{s}_fing"]
                curl = fg[finger][seg]
                q = Quaternion((1, 0, 0), math.radians(-curl))
                if seg == 0 and finger != "Thumb":
                    k = {"Index": 1.0, "Middle": 0.15, "Ring": -0.55, "Pinky": -1.25}[finger]
                    q = Quaternion((0, 0, 1), math.radians(-side * fg["spread"] * k)) @ q
            elif name.endswith("Sleeve"):
                s = "L" if name.startswith("Left") else "R"
                loc[name] = V((0, -pose[f"{s}_slide"], 0))
            elif name == "LeftHandStar":
                loc[name] = V((0, 0, -pose["star_lift"]))
                scl[name] = pose["star_scale"] * (1 + 0.04 * math.sin(2 * math.pi * t / (clip_len / max(1, round(clip_len / 1.6)))))
                q = Quaternion((0, 1, 0), 2 * math.pi * t / clip_len)
            elif name == "LeftHandMote":
                q = Quaternion((0, 1, 0), 2 * math.pi * 3 * t / clip_len)
            elif name == "Halo":
                q = Quaternion((0, 1, 0), 2 * math.pi * t / clip_len)
            elif name == "Orbit":
                q = Quaternion((0, 1, 0), -2 * math.pi * 2 * t / clip_len)
            elif name.startswith("Cloak"):
                nm = name[5:-1]
                j = int(name[-1])
                k = CLOAK["names"].index(nm)
                per = clip_len / max(1, round(clip_len / 5.2))
                ph = 2 * math.pi * (t / per) - k * math.pi / 4
                flare = (1.0 + 0.8 * j) * math.sin(ph)
                side = (0.6 + 0.5 * j) * math.sin(ph * 1.0 + 1.3)
                q = Quaternion((1, 0, 0), math.radians(flare)) @ Quaternion((0, 0, 1), math.radians(side))
            L[name] = q
            Mrot = q.to_matrix().to_4x4()
            if name in loc:
                Mrot = Matrix.Translation(loc[name]) @ Mrot
            if name in scl:
                Mrot = Mrot @ Matrix.Scale(scl[name], 4)
            M[name] = B @ Mrot
        return L, loc, scl


def aim_head(look):
    Z = look.normalized()  # the face's forward is the head bone's Z (front)
    Y = orth(UP, Z)
    X = Y.cross(Z)
    return Matrix((X, Y, Z)).transposed()


def two_bone(S, T, L1, L2, pole):
    d = T - S
    dist = min(d.length, (L1 + L2) * 0.999)
    u = d.normalized()
    a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist)
    h = math.sqrt(max(0.0, L1 * L1 - a * a))
    v = orth(pole - S, u)
    return S + u * a + v * h


# ====================================================================== build

def build_all(save=True, do_export=True):
    fresh_scene()
    scene = bpy.context.scene
    scene.render.fps = FPS

    # skeleton
    adata = bpy.data.armatures.new("watcher_rig")
    arm = bpy.data.objects.new("watcher_rig", adata)
    scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    spec = skeleton()
    for name, h, t, parent, zh, deform in spec:
        eb = adata.edit_bones.new(name)
        eb.head, eb.tail = h, t
        eb.align_roll(zh)
        eb.use_deform = deform
        if parent:
            eb.parent = adata.edit_bones[parent]
            eb.use_connect = False
        SEG[name] = (h.copy(), t.copy())
    bpy.ops.object.mode_set(mode="OBJECT")

    # body
    M = Mesh()
    build_robe(M)
    build_belt(M)
    build_mantle(M)
    build_hood(M)
    build_eyes(M)
    for s in ("Left", "Right"):
        build_sleeve(M, s)
        build_hand(M, s)
    build_star(M)
    build_halo(M)
    build_sigil(M)
    me = bpy.data.meshes.new("body")
    me.from_pydata([tuple(p) for p in M.v], [], M.f)
    me.update()
    me.shade_smooth()
    body = bpy.data.objects.new("body", me)
    scene.collection.objects.link(body)
    body.parent = arm
    groups = {}
    for i, wd in enumerate(M.w):
        for bn, wt in wd.items():
            if wt <= 1e-4:
                continue
            g = groups.get(bn) or body.vertex_groups.new(name=bn)
            groups[bn] = g
            g.add([i], wt, "REPLACE")
    mod = body.modifiers.new("rig", "ARMATURE")
    mod.object = arm
    print(f"body: {len(me.vertices)} verts, {len(me.polygons)} faces, {len(groups)} bone groups")

    # motion
    solver = Solver(arm)
    arm.animation_data_create()
    actions = []
    for clip, (length, keys) in CLIPS.items():
        act = bpy.data.actions.new(clip)
        act.use_fake_user = True
        arm.animation_data.action = act
        last = int(round(length * FPS))
        for fr in list(range(0, last, KEY_STEP)) + [last]:
            t = fr / FPS
            pose = sample_pose(keys, t)
            Lq, loc, scl = solver.solve(pose, t, length)
            for name, q in Lq.items():
                pb = arm.pose.bones[name]
                pb.rotation_mode = "QUATERNION"
                prev = pb.rotation_quaternion
                if fr > 0 and prev.dot(q) < 0:
                    q = -q
                pb.rotation_quaternion = q
                pb.keyframe_insert("rotation_quaternion", frame=fr, group=name)
                if name in loc:
                    pb.location = loc[name]
                    pb.keyframe_insert("location", frame=fr, group=name)
                if name in scl:
                    pb.scale = (scl[name],) * 3
                    pb.keyframe_insert("scale", frame=fr, group=name)
        set_linear(act)
        actions.append(act)
        print(f"{clip}: {length}s, {last // KEY_STEP + 1} keys")

    ad = arm.animation_data
    ad.action = None
    for a in actions:
        tr = ad.nla_tracks.new()
        tr.name = a.name
        st = tr.strips.new(a.name, int(a.frame_range[0]), a)
        if hasattr(st, "action_slot") and getattr(a, "slots", None):
            st.action_slot = a.slots[0]
    scene.frame_start, scene.frame_end = 0, int(CLIPS["watcher-sign"][0] * FPS)

    if save:
        os.makedirs(os.path.dirname(SOURCE), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=SOURCE)
    if do_export:
        os.makedirs(os.path.dirname(EXPORT), exist_ok=True)
        bpy.ops.object.select_all(action="DESELECT")
        bpy.ops.export_scene.gltf(
            filepath=EXPORT,
            export_format="GLB",
            export_animations=True,
            export_animation_mode="NLA_TRACKS",
            export_materials="NONE",
            export_texcoords=False,
            export_normals=False,  # the hologram never reads them, and flat faces would split every vertex
            export_morph=False,
            export_skins=True,
            export_yup=True,
            export_frame_step=1,
        )
        print("wrote", EXPORT, os.path.getsize(EXPORT))
    return arm, body


def fresh_scene():
    """An empty file. Headless: factory settings. In a live Blender, never reset the
    preferences or load a file (that can unload add-ons, the MCP bridge among them):
    just clear the current file's data. Save anything you need first."""
    if bpy.app.background:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        return
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.armatures, bpy.data.actions, bpy.data.materials, bpy.data.cameras, bpy.data.lights):
        for item in list(coll):
            coll.remove(item)


def set_linear(act):
    """Keys are dense samples of smooth curves: straight lines between them, no overshoot."""
    curves = []
    if hasattr(act, "layers") and len(getattr(act, "layers", [])):
        for layer in act.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    curves += list(bag.fcurves)
    else:
        curves = list(act.fcurves)
    for fc in curves:
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"


if __name__ == "__main__":
    build_all()
