"""Comprobaciones del rediseño contra el ensamble original."""
import glob, os, math, json
import numpy as np
import build123d as bd
import trimesh
from scipy.spatial import cKDTree
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder
from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from common import *

def dist(a, b):
    d = BRepExtrema_DistShapeShape(a.wrapped, b.wrapped); d.Perform(); return d.Value()

def tm(s, tol=0.01, ang=0.1):
    v, t = s.tessellate(tol, ang)
    return trimesh.Trimesh(np.array([[p.X, p.Y, p.Z] for p in v]), np.array(t), process=True)

def cyls(s):
    out = set()
    for f in s.faces():
        a = BRepAdaptor_Surface(f.wrapped)
        if a.GetType() == GeomAbs_Cylinder:
            c = a.Cylinder(); o = c.Axis().Location(); d = c.Axis().Direction()
            if abs(d.Z()) > 0.99: out.add((round(c.Radius(), 3), round(o.X(), 2), round(o.Y(), 2)))
    return out

parts = {}
for f in sorted(glob.glob("../brep/*.brep")):
    parts[os.path.basename(f)[:-5]] = bd.import_brep(f)
new = {n: bd.import_brep(f"out/{n}.brep") for n in LINKS}
ok = True
for n, P in LINKS.items():
    o, b = parts[n + "__0"], new[n]
    print(f"\n=== {n} ===", flush=True)
    # 1. interfaces: todo cilindro vertical del original (agujeros, buje, doble D) existe igual en el nuevo
    co, cn = cyls(o), cyls(b)
    falt = sorted(c for c in co if c not in cn and c[0] < 19)       # r=20 son los bordes de disco (el contorno cambia a proposito)
    print(f"1. cilindros del original: {len(co)}; presentes en el nuevo: {len(co) - len(falt)}; faltan: {falt}")
    # material del original dentro del nuevo, alrededor de cada interfaz
    for tag, y, r in (("A cubo r<11", P["yA"], 11.0), ("B disco r<19.3 (sin el chaflan del borde)", P["yB"], 19.3)):
        zone = bd.Pos(CX, y, P["z_top"] - 4) * bd.Cylinder(r, 12)
        lost = (o & zone) - b; extra = (b & zone) - o
        lv = sum(s.volume for s in lost.solids()) if lost else 0; ev = sum(s.volume for s in extra.solids()) if extra else 0
        print(f"   zona {tag}: material original que falta {lv:.3f} mm3; material añadido {ev:.3f} mm3")
        if lv > 0.5 or ev > 0.5: ok = False
    below = (o & (bd.Pos(CX, (P["yA"] + P["yB"]) / 2, P["z_top"] - PLATE - 5) * bd.Box(60, 250, 10))) - b
    bv = sum(s.volume for s in below.solids()) if below else 0
    print(f"   relieves del original bajo la placa (buje, tetones) que faltan en el nuevo: {bv:.3f} mm3")
    if bv > 0.05: ok = False
    # 2. interferencias con el resto del ensamble (nuevo frente al original), sobre mallas de 0,01 mm
    mb, mo = tm(b), tm(o)
    kdb = cKDTree(trimesh.sample.sample_surface(mb, 600000)[0])
    worst = []
    for k, p in parts.items():
        if k.split("__")[0] in LINKS: continue
        bb, pb = b.bounding_box(), p.bounding_box()
        if pb.min.X > bb.max.X + 2 or pb.max.X < bb.min.X - 2 or pb.min.Y > bb.max.Y + 2 or pb.max.Y < bb.min.Y - 2 or pb.min.Z > bb.max.Z + 2 or pb.max.Z < bb.min.Z - 2: continue
        mp = tm(p, 0.04, 0.25)
        def ov(m):
            try:
                r = trimesh.boolean.intersection([m, mp], engine="manifold"); return abs(r.volume) if len(r.faces) else 0.0
            except Exception as ex:
                return float("nan")
        vn, vo = ov(mb), ov(mo)
        sp = trimesh.sample.sample_surface(mp, min(250000, max(20000, int(mp.area * 40))))[0]
        sp = sp[(sp[:, 0] > bb.min.X - 3) & (sp[:, 0] < bb.max.X + 3) & (sp[:, 1] > bb.min.Y - 3) & (sp[:, 1] < bb.max.Y + 3) & (sp[:, 2] > bb.min.Z - 3) & (sp[:, 2] < bb.max.Z + 3)]
        dn = float(kdb.query(sp)[0].min()) if len(sp) else 99.0          # muestreo de superficies: +-0,1 mm
        worst.append((k, vo, vn, dn))
    print("2. pieza vecina: solape original -> solape nuevo (mm3), distancia minima nueva (mm, aprox.)")
    for k, vo, vn, dn in sorted(worst):
        flag = "" if vn <= vo + 0.05 else "   <-- NUEVO SOLAPE"
        if flag: ok = False
        print(f"   {k:28s} {vo:8.3f} -> {vn:8.3f}   d={dn:5.2f}{flag}", flush=True)
    # 3. tamaño
    bb = b.bounding_box(); sz = (bb.max.X - bb.min.X, bb.max.Y - bb.min.Y, bb.max.Z - bb.min.Z)
    print(f"3. envolvente {sz[0]:.1f} x {sz[1]:.1f} x {sz[2]:.1f} mm (cama 256): {'cabe' if max(sz) <= 256 else 'NO CABE'}; volumen {b.volume/1000:.2f} cm3 (original {o.volume/1000:.2f})")
    # 4. voladizos en la orientacion de impresion (cara superior original contra la cama)
    v, t = b.tessellate(0.03, 0.2); pts = np.array([[p.X, p.Y, p.Z] for p in v]); tri = pts[np.array(t)]
    nrm = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); ar = np.linalg.norm(nrm, axis=1) / 2; nz = nrm[:, 2] / (2 * ar + 1e-12)
    zc = tri[:, :, 2].mean(axis=1)
    # al imprimir, +z del modelo mira hacia la cama: un voladizo es una cara con normal hacia +z que no esta en la cama
    over = (nz > math.cos(math.radians(40))) & (zc < P["z_top"] - 0.05)
    print(f"4. voladizos de mas de 50 grados fuera de la cama: {ar[over].sum():.1f} mm2 en z = {sorted(set(np.round(zc[over] - P['z_top'], 2)))[:8]} (respecto a la cama)")
print("\nRESULTADO:", "OK" if ok else "REVISAR")
