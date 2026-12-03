"""Eslabones rediseñados del maestro SOMBRA (build123d). Coordenadas del ensamble original.
Cada eslabon = celosia generativa (placa de 5 mm) + nervio perimetral + collar del encoder,
con TODAS las interfaces del original (agujeros, doble D, buje, ranuras) copiadas por booleana."""
import json, os
import build123d as bd
from common import *

HERE = os.path.dirname(os.path.abspath(__file__))
ORIG = os.path.join(HERE, "..", "brep")
CH_TOP = 0.6     # chaflan de la cara que va contra la cama
CH_RIM = 1.0     # chaflan del nervio
CH_HOLE = 0.8    # chaflan de los vaciados (cara inferior)
GROOVE_IN, GROOVE_W, GROOVE_D = 1.6, 0.8, 0.4   # linea grabada: distancia al borde, ancho, profundidad

def _hole_faces(name):
    d = json.load(open(os.path.join(HERE, f"holes_{name}.json")))
    out = []
    for h in d["holes"]:
        for sgn in ((1,) if h["center"] else (1, -1)):
            pts = [(u, sgn * v) for u, v in h["pts"]]
            w = bd.Wire([bd.Spline(*pts, periodic=True)])
            out.append(bd.Face(w))
    return out

def _original(name):
    return bd.import_brep(os.path.join(ORIG, f"{name}__0.brep"))

def build(name, chamfer=True):
    P = LINKS[name]; L = P["yB"] - P["yA"]; zt = P["z_top"]; zb = zt - PLATE
    place = bd.Location((CX, P["yA"], 0), (0, 0, 90))          # local (u,v) -> mundo (x=CX-v, y=yA+u)
    out2d = outline_face(L, P["u2"], P["h_mid"])
    holes = _hole_faces(name)
    web2d = out2d
    for h in holes: web2d = web2d - h
    web = bd.extrude(bd.Pos(0, 0, zb) * (place * web2d), amount=PLATE)
    inner = bd.offset(out2d, amount=-RIM_W, kind=bd.Kind.ARC)
    rim2d = out2d - inner
    rim = bd.extrude(bd.Pos(0, 0, zb) * (place * rim2d), amount=-RIB)
    hc = RIB + 1.0                                               # el nervio muere en rampa de 45 grados junto a cada articulacion
    cutA = bd.Pos(CX, P["yA"], zb - hc / 2 + 0.001) * bd.Cone(R_DISC + CLEAR_A + hc, R_DISC + CLEAR_A, hc)
    cutB = bd.Pos(CX, P["yB"], zb - hc / 2 + 0.001) * bd.Cone(R_DISC + CLEAR_B + hc, R_DISC + CLEAR_B, hc)
    rim = rim - cutA - cutB
    body = web + rim

    if chamfer:
        try:
            top = [e for e in body.edges() if abs(e.bounding_box().min.Z - zt) < 1e-4 and abs(e.bounding_box().max.Z - zt) < 1e-4]
            body = bd.chamfer(top, CH_TOP)
        except Exception as ex:
            print("  chaflan superior omitido:", str(ex)[:80])
        try:
            zr = zb - RIB
            low = [e for e in body.edges() if abs(e.bounding_box().min.Z - zr) < 1e-4 and abs(e.bounding_box().max.Z - zr) < 1e-4]
            body = bd.chamfer(low, CH_RIM)
        except Exception as ex:
            print("  chaflan del nervio omitido:", str(ex)[:80])

        try:   # chaflan de los vaciados por la cara inferior (facetas que atrapan la luz)
            und = [e for e in body.edges() if e.geom_type == bd.GeomType.BSPLINE
                   and abs(e.bounding_box().min.Z - zb) < 1e-4 and abs(e.bounding_box().max.Z - zb) < 1e-4]
            body = bd.chamfer(und, CH_HOLE)
        except Exception as ex:
            print("  chaflan de vaciados omitido:", str(ex)[:80])

    # linea grabada en la cara superior, siguiendo el contorno
    g2d = bd.offset(out2d, amount=-GROOVE_IN, kind=bd.Kind.ARC) - bd.offset(out2d, amount=-GROOVE_IN - GROOVE_W, kind=bd.Kind.ARC)
    g2d = g2d - bd.Pos(L, 0) * bd.Circle(R_DISC + 0.5)            # no se graba la zona que queda prensada bajo el bearing_housing
    body = body - bd.extrude(bd.Pos(0, 0, zt) * (place * g2d), amount=-GROOVE_D)

    # --- interfaces copiadas del original ---
    orig = _original(name)
    topf = max((f for f in orig.faces() if f.geom_type == bd.GeomType.PLANE and abs(f.center().Z - zt) < 1e-3), key=lambda f: f.area)
    env = bd.extrude(bd.Face(topf.outer_wire()), amount=-PLATE)   # envolvente maciza de la placa original
    neg = env - orig                                               # todos los agujeros, ranuras y avellanados
    EPS = 0.02      # los cortes se alargan EPS por su lado abierto: evita caras coincidentes (membranas) en la booleana
    for sld in neg.solids():
        bb = sld.bounding_box(); cut = sld
        if abs(bb.max.Z - zt) < 1e-4: cut = cut + bd.Pos(0, 0, EPS) * sld
        if abs(bb.min.Z - zb) < 1e-4: cut = cut + bd.Pos(0, 0, -EPS) * sld
        body = body - cut
    # todo lo que el original tiene bajo la placa: buje del rotor (extremo A) y tetones de centrado del encoder (extremo B)
    L0 = P["yB"] - P["yA"]
    below = orig & (bd.Pos(CX, (P["yA"] + P["yB"]) / 2, zb - 5 - 0.001) * bd.Box(2 * R_DISC + 2, L0 + 2 * R_DISC + 2, 10))
    for sld in below.solids():
        body = body + (bd.Pos(0, 0, 0.001) * sld + sld)        # solapa 1 micra con la placa para que la union funda
    sol = body.solids()
    assert len(sol) == 1, f"{name}: {len(sol)} solidos"
    body = bd.Solid(sol[0].wrapped) if not isinstance(body, bd.Solid) else body
    body.label = name
    return body

if __name__ == "__main__":
    os.makedirs(os.path.join(HERE, "out"), exist_ok=True)
    for n in LINKS:
        b = build(n)
        o = _original(n)
        bb = b.bounding_box()
        import numpy as np
        v, t = b.tessellate(0.05, 0.3); c = np.array([[p.X, p.Y, p.Z] for p in v])[np.array(t)].mean(axis=1)
        P = LINKS[n]; zb = P["z_top"] - PLATE
        memb = int(((np.hypot(c[:, 0] - CX, c[:, 1] - P["yB"]) < 6) & (c[:, 2] > zb - 1) & (c[:, 2] < P["z_top"] + 1)).sum())
        assert memb == 0, f"{n}: membrana en el agujero central ({memb} triangulos)"
        print(n, "vol", round(b.volume), "(orig", round(o.volume), ") bbox", [round(v, 2) for v in (bb.min.X, bb.min.Y, bb.min.Z, bb.max.X, bb.max.Y, bb.max.Z)], "valido", b.is_valid)
        bd.export_brep(b, os.path.join(HERE, "out", f"{n}.brep"))
