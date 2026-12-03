import math, numpy as np, build123d as bd
import grip as G, params as P
from shapely.geometry import Polygon, MultiPolygon
from shapely.ops import unary_union
body = G.grip_body().shape; trig = G.trigger().shape; pin = G.pin().shape
fsr = G.LOC * G.fsr_shape()
piv = bd.Vector(*G.to_world(P.X_GRIP, P.PIVOT_Y, P.PIVOT_Z))
ax = bd.Axis(piv, (0, 0, -1))
def ov(a, b):
    try: return (a & b).volume
    except Exception: return float("nan")
print("PIVOTE (mundo)", tuple(round(v, 2) for v in piv))
print("solape pasador-mango (presion nominal 0):", round(ov(pin, body), 3), "mm3; distancia", round(pin.distance_to(body), 3))
print("pasador-gatillo: solape", round(ov(pin, trig), 3), " holgura radial", round((P.PIN_HOLE_TRIG - P.PIN_D) / 2, 2))
pad_c = bd.Vector(*G.to_world(P.X_GRIP, *P.face_pt(P.L_FSR, 0.05)))
def rot(sh, deg): return sh.rotate(ax, deg)
# sentido en que el gatillo se aprieta: el que acerca el pad al FSR
d0 = trig.distance_to(fsr)
s = 1 if rot(trig, 0.2).distance_to(fsr) < d0 or ov(rot(trig, 0.2), fsr) > 0 else -1
print("reposo: gatillo-mango solape", round(ov(trig, body), 3), " dist", round(trig.distance_to(body), 3), "| pad-FSR dist", round(d0, 3))
th = math.degrees(P.PAD_TRAVEL / P.L_FSR)
for k, nm in ((0.5, "medio recorrido"), (0.98, "justo antes del tope"), (1.15, "15 % mas alla del tope")):
    t = rot(trig, s * th * k)
    print(f"{nm:24s} giro {s*th*k:+.3f} deg: solape gatillo-mango {ov(t, body):.3f} mm3, pad-FSR {ov(t, fsr):.3f} mm3")
# soltando: el gatillo gira hacia fuera hasta el tope de reposo
for deg in (2, 5, 8, 12):
    t = rot(trig, -s * deg); print(f"abierto {deg:2d} deg: solape gatillo-mango {ov(t, body):.3f}")
# grabado dentro de la cara plana del mango
c = G.handle_corners()
face = Polygon(c).buffer(-(P.BED_CHAMFER + 1.0))
e = G.engraving_local()
pts = []
for f in e.faces():
    for v in f.vertices(): pts.append((v.Y, v.Z))
pts = np.array(pts)
from shapely.geometry import MultiPoint
hull = MultiPoint([tuple(p) for p in pts]).convex_hull
print("grabado: dentro de la cara plana:", face.contains(hull), " largo x alto ~", [round(x, 1) for x in (np.ptp(pts @ np.array([-P.D[0], -P.D[1]])), np.ptp(pts @ np.array(P.N)))])
cen = np.array(hull.centroid.coords[0]); fc = np.array(Polygon(c).centroid.coords[0])
print("centro del grabado vs centro del mango (mm):", np.round(cen - fc, 2))
print("pasador: largo", round(pin.bounding_box().size.Z, 2), "vol", round(pin.volume), "mm3")
