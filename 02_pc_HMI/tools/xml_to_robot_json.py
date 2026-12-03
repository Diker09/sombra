#!/usr/bin/env python3
"""Genera hmi/assets/robot/robot.json desde so_arm100.xml (el XML no se modifica).
Resuelve las clases <default> y deja solo lo que necesita el visor; copia los STL visuales.
Uso: python3 tools/xml_to_robot_json.py modelo_original/so_arm100.xml hmi/assets/robot/robot.json"""
import json, math, shutil, sys, xml.etree.ElementTree as ET
from pathlib import Path

src, out = Path(sys.argv[1]), Path(sys.argv[2])
root = ET.parse(src).getroot()
fl = lambda s: [float(x) for x in s.split()]
assert root.find("compiler").get("angle") == "radian"
assert root.find("compiler").get("eulerseq", "xyz") == "xyz"


def qmul(a, b):  # cuaternion w,x,y,z
    w1, x1, y1, z1 = a; w2, x2, y2, z2 = b
    return [w1*w2-x1*x2-y1*y2-z1*z2, w1*x2+x1*w2+y1*z2-z1*y2,
            w1*y2-x1*z2+y1*w2+z1*x2, w1*z2+x1*y2-y1*x2+z1*w2]

def qax(i, a):
    q = [math.cos(a/2), 0, 0, 0]; q[1+i] = math.sin(a/2); return q

def unit(q):
    n = math.sqrt(sum(c*c for c in q)); return [c/n for c in q]


jdef, gdef = {}, {}  # clase -> atributos
for d in root.iter("default"):
    c = d.get("class")
    if c:
        if d.find("joint") is not None: jdef[c] = d.find("joint").attrib
        if d.find("geom") is not None: gdef[c] = d.find("geom").attrib
mats = {m.get("name"): fl(m.get("rgba")) for m in root.iter("material")}
meshfile = {m.get("name"): m.get("file") for m in root.iter("mesh")}
joints, files = [], set()


def body(el):
    b = {"name": el.get("name"), "pos": fl(el.get("pos", "0 0 0")), "joint": None, "geoms": [], "children": []}
    if el.get("quat"):
        q = unit(fl(el.get("quat")))
    elif el.get("euler"):
        e = fl(el.get("euler")); q = qmul(qmul(qax(0, e[0]), qax(1, e[1])), qax(2, e[2]))
    else:
        q = [1, 0, 0, 0]
    b["quat_wxyz"] = q
    j = el.find("joint")
    if j is not None:
        a = {**jdef.get(j.get("class"), {}), **j.attrib}
        b["joint"] = {"name": j.get("name"), "axis": fl(a["axis"]), "range": fl(a["range"])}
        joints.append(j.get("name"))
    for g in el.findall("geom"):
        cls = g.get("class")
        if cls in ("visual", "motor_visual") and g.get("mesh"):  # se omiten colisiones
            mat = g.get("material") or gdef[cls]["material"]
            b["geoms"].append({"mesh": meshfile[g.get("mesh")], "rgba": mats[mat]})
            files.add(meshfile[g.get("mesh")])
    b["children"] = [body(c) for c in el.findall("body")]
    return b


tree = body(root.find("worldbody").find("body"))
assert [a.get("joint") for a in root.find("actuator")] == joints, "actuadores != articulaciones"
poses = {k.get("name"): fl(k.get("qpos")) for k in root.iter("key")}
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps({"source": src.name, "units": "m, rad", "joints": joints,
                           "poses_sim": poses, "root": tree}, indent=1))
for f in files:
    shutil.copy(src.parent / "assets" / f, out.parent / f)
print(f"{len(joints)} articulaciones: {joints}\n{len(files)} STL visuales copiados")
