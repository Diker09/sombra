import numpy as np, build123d as bd
import grip as G, params as P
OUT = "entrega"
body = G.grip_body().shape; trig = G.trigger().shape; pin = G.pin().shape
def lay(shape, n_down):
    """Gira la pieza para que la cara de normal n_down quede contra la cama (z=0) y la centra en XY."""
    pl = bd.Plane(origin=(0, 0, 0), z_dir=tuple(-np.array(n_down, float)))
    s = pl.to_local_coords(shape)
    bb = s.bounding_box()
    return bd.Pos(-(bb.min.X + bb.max.X) / 2, -(bb.min.Y + bb.max.Y) / 2, -bb.min.Z) * s
# normal de la cara plana del pasador (la plana mas grande paralela al eje)
flat = max((f for f in pin.faces() if f.geom_type == bd.GeomType.PLANE and abs(f.normal_at().Z) < 0.01), key=lambda f: f.area)
n_pin = tuple(flat.normal_at())
parts = {"mango_pistola_v2": (body, (0, 0, 1)), "gatillo_v2": (trig, (0, 0, 1)), "pasador_gatillo": (pin, n_pin)}
for nm, (sh, n) in parts.items():
    p = lay(sh, n)
    bb = p.bounding_box()
    bd.export_stl(p, f"{OUT}/piezas_stl/{nm}.stl", tolerance=0.02, angular_tolerance=0.1)
    bd.export_step(sh, f"{OUT}/piezas_step/{nm}.step")
    print(nm, "tamano de impresion", [round(v, 1) for v in (bb.size.X, bb.size.Y, bb.size.Z)], "vol", round(sh.volume / 1000, 2), "cm3")
asm = bd.Compound(children=[body, trig, pin, G.LOC * G.fsr_shape()])
bd.export_step(G.grip_assembly().shape, f"{OUT}/piezas_step/mango_v2_ensamble.step")
