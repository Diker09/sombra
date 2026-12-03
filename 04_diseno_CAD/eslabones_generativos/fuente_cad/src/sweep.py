"""Recorrido libre de las articulaciones 2 y 3: original frente a nuevo (cortes en planta cada 0,5 mm)."""
import glob, os, math
import numpy as np, trimesh
import build123d as bd
from shapely.geometry import Polygon
from shapely.ops import unary_union
from shapely import affinity
from common import *

def tm(s):
    v, t = s.tessellate(0.05, 0.3)
    return trimesh.Trimesh(np.array([[p.X, p.Y, p.Z] for p in v]), np.array(t), process=True)

def cut(m, z):
    sec = m.section(plane_origin=[0, 0, z], plane_normal=[0, 0, 1])
    if sec is None: return None
    out = None
    for ring in sorted((Polygon(d[:, :2]) for d in sec.discrete if len(d) >= 4), key=lambda p: -p.area):
        if not ring.is_valid: ring = ring.buffer(0)
        out = ring if out is None else out.symmetric_difference(ring)
    return out

parts = {os.path.basename(f)[:-5]: bd.import_brep(f) for f in sorted(glob.glob("../brep/*.brep"))}
new = {n: bd.import_brep(f"out/{n}.brep") for n in LINKS}
MOVING = ("rotor", "washer_round", "608_bearing", "Part_1")

def free_range(link, axis_y, ymax_obst, extra=()):
    lm = tm(link); bb = link.bounding_box()
    obst = []
    for k, p in parts.items():
        lab = k.split("__")[0]
        if lab in LINKS or lab in MOVING: continue
        pb = p.bounding_box()
        if pb.max.Y > ymax_obst or pb.max.Z < bb.min.Z or pb.min.Z > bb.max.Z: continue
        c = p.center()
        if lab.startswith("M3") and math.hypot(c.X - CX, c.Y - axis_y) < 12: continue     # tornillo del propio eje
        obst.append(tm(p))
    obst += [tm(e) for e in extra]
    zs = np.arange(bb.min.Z + 0.25, bb.max.Z, 0.5)
    slices = []
    for z in zs:
        a = cut(lm, z)
        if a is None or a.is_empty: continue
        os_ = [c for c in (cut(o, z) for o in obst) if c is not None and not c.is_empty]
        if os_: slices.append((a, unary_union(os_)))
    hit = {}
    for th in range(-180, 181, 1):
        hit[th] = any(affinity.rotate(a, th, origin=(CX, axis_y)).intersection(o).area > 0.02 for a, o in slices)
    lo = hi = 0
    if hit[0]: return None
    while lo > -180 and not hit[lo - 1]: lo -= 1
    while hi < 180 and not hit[hi + 1]: hi += 1
    return lo, hi

P1, P2 = LINKS["link_shoulder_to_elbow"], LINKS["link_elbow_to_wrist"]
for tag, l1, l2 in (("ORIGINAL", parts["link_shoulder_to_elbow__0"], parts["link_elbow_to_wrist__0"]), ("NUEVO", new["link_shoulder_to_elbow"], new["link_elbow_to_wrist"])):
    r2 = free_range(l1, P1["yA"], -176.0)
    r3 = free_range(l2, P2["yA"], -88.0, extra=[l1])
    print(f"{tag}: articulacion 2 (eslabon hombro-codo) libre {r2}; articulacion 3 (eslabon codo-muñeca) libre {r3}", flush=True)
