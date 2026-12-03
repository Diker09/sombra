"""Espesor minimo de pared en planta (corte a media placa), por eje medio."""
import numpy as np, trimesh
import build123d as bd
from shapely.geometry import Polygon, Point
from skimage.morphology import medial_axis
from matplotlib.path import Path
from common import *
for n, P in LINKS.items():
    b = bd.import_brep(f"out/{n}.brep")
    v, t = b.tessellate(0.02, 0.1)
    m = trimesh.Trimesh(np.array([[p.X, p.Y, p.Z] for p in v]), np.array(t))
    sec = m.section(plane_origin=[0, 0, P["z_top"] - 2.5], plane_normal=[0, 0, 1])
    bb = b.bounding_box(); h = 0.08
    xs = np.arange(bb.min.X - 1, bb.max.X + 1, h); ys = np.arange(bb.min.Y - 1, bb.max.Y + 1, h)
    X, Y = np.meshgrid(xs, ys, indexing="ij"); pts = np.c_[X.ravel(), Y.ravel()]
    mask = np.zeros(len(pts), dtype=bool)
    for d in sec.discrete:
        mask ^= Path(d[:, :2]).contains_points(pts)            # par-impar: agujeros dentro del contorno
    mask = mask.reshape(X.shape)
    skel, dist = medial_axis(mask, return_distance=True)
    w = 2 * dist[skel] * h
    # se ignoran las puntas del esqueleto pegadas al borde (esquinas), que no son paredes
    ww = np.sort(w[w > 0.8])
    xi, yi = np.where(skel & (2 * dist * h < 2.2) & (2 * dist * h > 0.8))
    locs = sorted({(round(float(ys[j] - P["yA"]), 0), round(float(xs[i] - CX), 0)) for i, j in zip(xi, yi)})
    print(f"{n}: pared minima {ww[0]:.2f} mm; percentil 1: {np.percentile(ww, 1):.2f} mm; zonas < 2,2 mm (u, v): {locs[:12]}")
