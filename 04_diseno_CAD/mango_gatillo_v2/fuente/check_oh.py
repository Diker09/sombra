"""Area de voladizo (> 45 grados respecto a la vertical de impresion) de una pieza, sin contar la cara de la cama."""
import sys, numpy as np, build123d as bd
def tess(shape, tol=0.05):
    v, t = shape.tessellate(tol, 0.2)
    P = np.array([[p.X, p.Y, p.Z] for p in v]); T = np.array(t); return P, T
def overhang(shape, up, limit=45.0, bed_tol=0.15):
    P, T = tess(shape); up = np.array(up, float) / np.linalg.norm(up)
    a, b, c = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]
    n = np.cross(b - a, c - a); area = np.linalg.norm(n, axis=1) / 2; n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    h = P @ up; hmin = h.min(); hc = ((a + b + c) / 3) @ up
    down = n @ up < -np.sin(np.radians(limit))
    on_bed = hc < hmin + bed_tol
    m = down & ~on_bed
    return area[m].sum(), area[down & on_bed].sum(), (a + b + c)[m] / 3, area[m]
