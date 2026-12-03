"""Estimado de filamento PETG. Modelo: cascara (paredes + capas solidas) + relleno parcial del interior."""
import glob, os, math, collections
import trimesh, build123d as bd
from common import *
RHO = 1.27                       # g/cm3, PETG
G_PER_M = math.pi * (1.75 / 2) ** 2 * RHO / 1000 * 1000   # g por metro de filamento de 1,75 mm
def masa(vol, area, shell, infill):
    vs = min(vol, area * shell)                 # volumen de cascara, acotado por el volumen total
    return RHO * (vs + infill * (vol - vs)) / 1000
print(f"1 m de filamento de 1,75 mm = {G_PER_M:.2f} g")
tot = 0
print("\nESLABONES NUEVOS (4 perimetros, 5 capas solidas arriba/abajo, 40 % de relleno)")
for f in sorted(glob.glob("entrega/piezas_stl/*.stl")):
    m = trimesh.load(f)
    g = masa(m.volume, m.area, 1.6, 0.40); gs = RHO * m.volume / 1000
    print(f"  {os.path.basename(f):28s} estanco={m.is_watertight} vol {m.volume/1000:6.2f} cm3 -> {g:5.1f} g  ({g/G_PER_M:4.1f} m)   [macizo: {gs:.1f} g]")
    tot += g
print(f"  total eslabones: {tot:.0f} g = {tot/G_PER_M:.1f} m")
NO = ("M3", "608_bearing", "Part_1", "fsr402", "fsr_rubber_puck")
acc = collections.defaultdict(lambda: [0, 0.0])
for f in sorted(glob.glob("../brep/*.brep")):
    lab = os.path.basename(f).split("__")[0]
    if lab.startswith(NO) or lab in LINKS: continue
    s = bd.import_brep(f)
    g = masa(s.volume, s.area, 1.2, 0.30 if lab == "grip_body" else 0.20)
    acc[lab][0] += 1; acc[lab][1] += g
print("\nRESTO DE PIEZAS IMPRESAS DEL MAESTRO (3 perimetros, 20 % de relleno; mango 30 %)")
rest = 0
for k, (n, g) in sorted(acc.items(), key=lambda kv: -kv[1][1]):
    print(f"  {k:26s} x{n}  {g:6.1f} g"); rest += g
print(f"  total resto: {rest:.0f} g = {rest/G_PER_M:.0f} m")
print(f"\nTODO EL MAESTRO: {tot+rest:.0f} g = {(tot+rest)/G_PER_M:.0f} m")
