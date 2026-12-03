"""Exporta STEP (posicion de ensamble), STL (orientacion de impresion) y el ensamble completo con los eslabones nuevos."""
import glob, os, math, json
import build123d as bd
from common import *
OUT = "entrega"; os.makedirs(f"{OUT}/piezas_step", exist_ok=True); os.makedirs(f"{OUT}/piezas_stl", exist_ok=True)
new = {n: bd.import_brep(f"out/{n}.brep") for n in LINKS}
NOMBRE = {"link_shoulder_to_elbow": "eslabon_hombro_codo", "link_elbow_to_wrist": "eslabon_codo_muneca"}
for n, b in new.items():
    b.label = n
    bd.export_step(b, f"{OUT}/piezas_step/{NOMBRE[n]}.step")
    P = LINKS[n]
    # orientacion de impresion: cara superior original contra la cama, largo en X, centrado
    p = bd.Pos(-CX, -(P["yA"] + P["yB"]) / 2, -P["z_top"]) * b
    p = bd.Rot(180, 0, 0) * p
    p = bd.Rot(0, 0, 90) * p
    bb = p.bounding_box(); assert abs(bb.min.Z) < 1e-6, bb.min.Z
    bd.export_stl(p, f"{OUT}/piezas_stl/{NOMBRE[n]}.stl", tolerance=0.01, angular_tolerance=0.08)
    print(NOMBRE[n], "STL", [round(v, 1) for v in (bb.max.X - bb.min.X, bb.max.Y - bb.min.Y, bb.max.Z - bb.min.Z)])
kids = []
for f in sorted(glob.glob("../brep/*.brep")):
    lab = os.path.basename(f).split("__")[0]
    s = new[lab] if lab in new else bd.import_brep(f)
    s.label = lab; kids.append(s)
asm = bd.Compound(label="maestro_sombra", children=kids)
bd.export_step(asm, f"{OUT}/maestro_eslabones_generativos.step")
print("ensamble:", len(kids), "piezas")
