"""Optimizacion topologica 2D (SIMP) de la celosia en planta de cada eslabon.
Empotrado en el cubo del extremo A, cargas lateral y axial en el cubo del extremo B.
Salida: holes_<link>.json con los contornos de los vaciados (coordenadas locales u,v)."""
import json, sys
import numpy as np
from scipy import ndimage, sparse
from scipy.sparse.linalg import splu
from matplotlib.path import Path
from skimage import measure
from common import *

H = 0.6            # tamaño de elemento (mm)
VOLFRAC = 0.34     # fraccion de material en la zona libre
RMIN = 1.75        # radio de filtro (mm) -> miembros de ~3 mm o mas
PENAL = 3.0
ITERS = 90

def run(name):
    P = LINKS[name]; L = P["yB"] - P["yA"]
    poly = Path(np.array(json.load(open(f"outline_{name}.json"))))
    u0, u1, v0, v1 = -22.0, L + 22.0, -22.2, 22.2
    nx, ny = int(round((u1 - u0) / H)), int(round((v1 - v0) / H))
    uc = u0 + (np.arange(nx) + 0.5) * H; vc = v0 + (np.arange(ny) + 0.5) * H
    U, V = np.meshgrid(uc, vc, indexing="ij")            # (nx, ny)
    inside = poly.contains_points(np.c_[U.ravel(), V.ravel()]).reshape(nx, ny)
    dist = ndimage.distance_transform_edt(inside) * H
    rA = np.hypot(U, V); rB = np.hypot(U - L, V)
    solid = inside & ((dist < RIM_W + 1.6) | (rA < 11.5) | (rB < R_DISC))
    for s in P["slots"]:
        solid |= inside & (np.abs(U - s) < 5.6) & (np.abs(V) < 5.6)
    solid |= inside & (np.hypot(U - P["rubber"], V) < 8.6)
    for ang in (120.0, 240.0):                           # dos radios del cubo A (con el cuello forman 3 radios)
        ca, sa = np.cos(np.radians(ang)), np.sin(np.radians(ang))
        solid |= inside & (np.abs(-U*sa + V*ca) < 1.7) & ((U*ca + V*sa) > 0) & (rA < 20)
    free = inside & ~solid

    # --- FEM Q4 ---
    nu = 0.3
    k = np.array([1/2-nu/6, 1/8+nu/8, -1/4-nu/12, -1/8+3*nu/8, -1/4+nu/12, -1/8-nu/8, nu/6, 1/8-3*nu/8])
    KE = 1/(1-nu**2)*np.array([
        [k[0],k[1],k[2],k[3],k[4],k[5],k[6],k[7]],[k[1],k[0],k[7],k[6],k[5],k[4],k[3],k[2]],
        [k[2],k[7],k[0],k[5],k[6],k[3],k[4],k[1]],[k[3],k[6],k[5],k[0],k[7],k[2],k[1],k[4]],
        [k[4],k[5],k[6],k[7],k[0],k[1],k[2],k[3]],[k[5],k[4],k[3],k[2],k[1],k[0],k[7],k[6]],
        [k[6],k[3],k[4],k[1],k[2],k[7],k[0],k[5]],[k[7],k[2],k[1],k[4],k[3],k[6],k[5],k[0]]])
    ndof = 2*(nx+1)*(ny+1)
    elx, ely = np.meshgrid(np.arange(nx), np.arange(ny), indexing="ij")
    n1 = (ny+1)*elx + ely; n2 = (ny+1)*(elx+1) + ely
    edof = np.stack([2*n1+2, 2*n1+3, 2*n2+2, 2*n2+3, 2*n2, 2*n2+1, 2*n1, 2*n1+1], axis=-1).reshape(-1, 8)
    iK = np.kron(edof, np.ones((8, 1), dtype=int)).ravel(); jK = np.kron(edof, np.ones((1, 8), dtype=int)).ravel()
    un = u0 + np.arange(nx+1)*H; vn = v0 + np.arange(ny+1)*H
    UN, VN = np.meshgrid(un, vn, indexing="ij"); nid = (ny+1)*np.arange(nx+1)[:, None] + np.arange(ny+1)[None, :]
    fixed_nodes = nid[np.hypot(UN, VN) < 10.0]
    fixed = np.r_[2*fixed_nodes, 2*fixed_nodes+1]
    load_nodes = nid[np.hypot(UN - L, VN) < 8.0]
    F = np.zeros((ndof, 2))
    F[2*load_nodes+1, 0] = 1.0/len(load_nodes)      # lateral (v)
    F[2*load_nodes, 1] = 1.0/len(load_nodes)        # axial (u)
    wcase = np.array([1.0, 0.08])
    freedofs = np.setdiff1d(np.arange(ndof), fixed)

    # filtro de densidad
    rpx = RMIN / H; rr = int(np.ceil(rpx))
    yy, xx = np.mgrid[-rr:rr+1, -rr:rr+1]; ker = np.maximum(0, rpx - np.hypot(xx, yy))
    Hs = ndimage.convolve(np.ones((nx, ny)), ker, mode="constant")
    filt = lambda a: ndimage.convolve(a, ker, mode="constant") / Hs

    x = np.where(free, VOLFRAC, np.where(solid, 1.0, 0.0)).astype(float)
    Emin, E0 = 1e-9, 1.0
    for it in range(ITERS):
        xp = filt(x); xp[solid] = 1.0; xp[~inside] = 0.0
        sK = (KE.ravel()[None, :] * (Emin + xp.ravel()**PENAL * (E0 - Emin))[:, None]).ravel()
        K = sparse.coo_matrix((sK, (iK, jK)), shape=(ndof, ndof)).tocsc()
        lu = splu(K[freedofs][:, freedofs])
        dc = np.zeros(nx*ny); c = 0.0
        for j in range(2):
            Uv = np.zeros(ndof); Uv[freedofs] = lu.solve(F[freedofs, j])
            ue = Uv[edof]; ce = np.einsum("ij,jk,ik->i", ue, KE, ue)
            c += wcase[j] * float(((Emin + xp.ravel()**PENAL*(E0-Emin)) * ce).sum())
            dc -= wcase[j] * PENAL * xp.ravel()**(PENAL-1) * (E0-Emin) * ce
        dc = filt(dc.reshape(nx, ny)); dv = filt(np.ones((nx, ny)))
        dc = 0.5*(dc + dc[:, ::-1])                       # simetria respecto al eje del eslabon
        l1, l2, move = 0.0, 1e9, 0.15
        while (l2 - l1)/(l1 + l2 + 1e-12) > 1e-4:
            lm = 0.5*(l1 + l2)
            xn = np.clip(x*np.sqrt(np.maximum(-dc, 0)/dv/lm), np.maximum(0, x-move), np.minimum(1, x+move))
            if xn[free].mean() > VOLFRAC: l1 = lm
            else: l2 = lm
        xn[solid] = 1.0; xn[~inside] = 0.0
        ch = np.abs(xn - x).max(); x = 0.5*(xn + xn[:, ::-1])
        if it % 15 == 0 or it == ITERS-1: print(f"  {name} it {it:3d} c={c:.3f} ch={ch:.3f}", flush=True)
    xp = filt(x); xp[solid] = 1.0; xp[~inside] = 0.0
    np.save(f"dens_{name}.npy", xp)

    # --- contornos de los vaciados ---
    Z = 4; fine = ndimage.zoom(xp, Z, order=1); fin_in = ndimage.zoom(inside.astype(float), Z, order=1) > 0.5
    fsolid = ndimage.zoom(solid.astype(float), Z, order=1) > 0.5
    fine = ndimage.gaussian_filter(fine, 2.2); fine[fsolid] = 1.0
    void = (fine < 0.5) & fin_in & ~fsolid
    void = ndimage.binary_opening(void, iterations=2)
    lab, n = ndimage.label(void)
    hf = H / Z; holes = []
    for i in range(1, n+1):
        m = lab == i; area = m.sum()*hf*hf
        if area < 16: continue
        cu, cv = ndimage.center_of_mass(m); cvmm = v0 + (cv+0.5)*hf
        if cvmm < -0.6: continue                          # se reconstruye por simetria
        g = ndimage.gaussian_filter(ndimage.binary_erosion(m, iterations=3).astype(float), 4.5)
        cs = max(measure.find_contours(g, 0.5), key=len)[:-1]
        pts = np.c_[u0 + (cs[:, 0]+0.5)*hf, v0 + (cs[:, 1]+0.5)*hf]
        for _ in range(1):
            pts = ndimage.gaussian_filter1d(pts, 5, axis=0, mode="wrap")
        d = np.r_[0, np.cumsum(np.hypot(*np.diff(np.r_[pts, pts[:1]], axis=0).T))]
        per = d[-1]; npt = max(12, int(per/2.0))
        s = np.linspace(0, per, npt, endpoint=False)
        cl = np.r_[pts, pts[:1]]
        q = np.c_[np.interp(s, d, cl[:, 0]), np.interp(s, d, cl[:, 1])]
        holes.append(dict(area=float(area), center=bool(abs(cvmm) <= 0.6), pts=q.round(3).tolist()))
    json.dump(dict(L=L, holes=holes), open(f"holes_{name}.json", "w"))
    print(f"  {name}: {len(holes)} vaciados unicos, fraccion solida total {xp[inside].mean():.2f}")

    import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(14, 5)); ax.imshow(1-xp.T, cmap="gray", origin="lower", extent=[u0, u1, v0, v1])
    for h in holes:
        q = np.array(h["pts"] + h["pts"][:1]); ax.plot(q[:, 0], q[:, 1], "r-", lw=1)
        if not h["center"]: ax.plot(q[:, 0], -q[:, 1], "c-", lw=1)
    ax.set_aspect("equal"); fig.savefig(f"topo_{name}.png", dpi=110, bbox_inches="tight")

if __name__ == "__main__":
    for n in (sys.argv[1:] or LINKS): run(n)
