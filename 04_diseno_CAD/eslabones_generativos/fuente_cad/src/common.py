"""Parametros y contorno comun de los eslabones rediseñados (mm, coordenadas del ensamble original)."""
import math
import build123d as bd

CX = 198.79526                 # x del plano medio de los eslabones
R_DISC = 20.0              # radio de los discos originales (= housings de 40 mm)
PLATE = 5.0                # espesor de la placa original (se conserva)
RIB = 5.0                  # altura del nervio perimetral bajo la placa
RIM_W = 3.2                # ancho del nervio perimetral
CLEAR_B = 0.4              # holgura radial nervio - encoder_housing del extremo B (fijo al eslabon)
CLEAR_A = 1.0              # holgura radial nervio - bearing_housing de la articulacion anterior (gira)
H_A = 12.5                 # semiancho del cuello junto al extremo A (= original, no reduce el recorrido)
U_NECK = 34.0              # el cuello mantiene H_A hasta esta distancia del eje A (zona del soporte de reposo)
R_BLEND = 12.0             # radio de los empalmes concavos del contorno

LINKS = {
    # yA, yB: ejes de las articulaciones; z_top: cara superior original; pads en u (mm desde A)
    "link_shoulder_to_elbow": dict(yA=-200.96093, yB=-110.96093, z_top=-75.70809, slots=[45.0], rubber=63.46, u2=74.0, h_mid=18.5),
    "link_elbow_to_wrist":    dict(yA=-110.96093, yB=24.03907, z_top=-57.90809, slots=[52.5, 82.5], rubber=26.46, u2=108.0, h_mid=19.5),
}

def outline_face(L, u2, h_mid):
    """Contorno en planta, local: A en (0,0), B en (L,0).
    Extremos identicos al original (discos R20 y cuello de semiancho H_A); el centro se ensancha en hoja."""
    a = bd.Circle(R_DISC)
    b = bd.Pos(L, 0) * bd.Circle(R_DISC)
    neck = bd.Polygon((0, -H_A), (L, -H_A), (L, H_A), (0, H_A), align=None)
    u1 = U_NECK - 4.0
    top = bd.ThreePointArc((u1, H_A - 1), ((u1 + u2) / 2, h_mid), (u2, H_A - 1))
    bot = bd.ThreePointArc((u2, -H_A + 1), ((u1 + u2) / 2, -h_mid), (u1, -H_A + 1))
    lens = bd.Face(bd.Wire([top, bd.Line((u2, H_A - 1), (u2, -H_A + 1)), bot, bd.Line((u1, -H_A + 1), (u1, H_A - 1))]))
    if lens.normal_at(lens.center()).Z < 0: lens = -lens          # misma orientacion que el resto, o la union no las funde
    f = a + b + neck + lens
    f = bd.offset(f, amount=R_BLEND, kind=bd.Kind.ARC)
    f = bd.offset(f, amount=-R_BLEND, kind=bd.Kind.ARC)
    fs = f.faces()
    assert len(fs) == 1, f"el contorno debe ser una sola cara, hay {len(fs)}"
    return fs[0]

def sample_outline(face, step=0.25):
    pts = []
    for e in face.outer_wire().order_edges() if hasattr(face.outer_wire(), "order_edges") else face.outer_wire().edges():
        n = max(2, int(e.length / step))
        for i in range(n):
            p = e.position_at(i / n)
            pts.append((p.X, p.Y))
    return pts
