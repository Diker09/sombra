"""Mango tipo pistola con gatillo sobre FSR 402 para el maestro SOMBRA (mano derecha).

Piezas: grip_body (cabeza + mango + guardamonte + brazo lateral + base sobre el estante), trigger,
y las piezas compradas que se dibujan para comprobar el montaje (puck de goma, FSR, tornillos).
"""
import math
import build123d as bd
from cad import model

from params import *  # noqa: F401,F403  (parametros con nombre en mayusculas)
import params as P

X0, X1 = P.X_GRIP - P.W_GRIP / 2, P.X_GRIP + P.W_GRIP / 2
UP = bd.Vector(0, -P.N[0], -P.N[1])      # hacia dentro de la cara frontal del mango


def poly_yz(pts, x):
    """Cara plana en el plano x=cte a partir de puntos (y, z)."""
    return bd.Face(bd.Wire.make_polygon([bd.Vector(x, y, z) for y, z in pts], close=True))


def fillet_at(face, pts_r):
    for (y, z), r in pts_r:
        v = min(face.vertices(), key=lambda v: (v.Y - y) ** 2 + (v.Z - z) ** 2)
        face = bd.fillet(v, r)
    return face


def bezier(p0, p1, p2, p3, n=48):
    out = []
    for i in range(n + 1):
        u = i / n
        a, b, c, d = (1 - u) ** 3, 3 * u * (1 - u) ** 2, 3 * u * u * (1 - u), u ** 3
        out.append((a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]))
    return out


def thick_curve(center, w):
    """Poligono cerrado de ancho w alrededor de una polilinea (y, z)."""
    left, right = [], []
    for i, (y, z) in enumerate(center):
        ya, za = center[max(i - 1, 0)]
        yb, zb = center[min(i + 1, len(center) - 1)]
        ty, tz = yb - ya, zb - za
        L = math.hypot(ty, tz)
        ny, nz = -tz / L, ty / L
        left.append((y + ny * w / 2, z + nz * w / 2))
        right.append((y - ny * w / 2, z - nz * w / 2))
    return left + right[::-1]


def sn(pts):
    return [P.face_pt(s, n) for s, n in pts]


def cyl_along(center, direction, d, length):
    """Cilindro de diametro d que empieza en center y avanza length en direction."""
    pl = bd.Plane(origin=center, z_dir=direction)
    return pl * bd.Cylinder(d / 2, length, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN))


def channel(points, d):
    """Conducto de cable: cilindros entre puntos 3D con esferas en las esquinas."""
    solid = None
    for a, b in zip(points, points[1:]):
        a, b = bd.Vector(*a), bd.Vector(*b)
        seg = cyl_along(a, b - a, d, (b - a).length)
        solid = seg if solid is None else solid + seg
    for p in points[1:-1]:
        solid += bd.Pos(*p) * bd.Sphere(d / 2)
    return solid


# ------------------------------------------------------------------ cuerpo
def guard_center():
    return [(P.HEAD_FRONT - 2.5, P.HEAD_TOP - 12)] + bezier((P.HEAD_FRONT - 2.5, P.HEAD_BOT + 4), (P.HEAD_FRONT + 3, -50), (P.HEAD_FRONT + 2, -92), (83, -90))


LOC = bd.Pos(P.PLACE[0], 0, P.PLACE[1]) * bd.Rot(0, 90, 0)    # marco local de la pistola -> ensamble


def to_world(x, y, z):
    return (z + P.PLACE[0], y, -x + P.PLACE[1])            # igual que LOC: Rot(y=90) y luego Pos


def pistol_local():
    """Cabeza + mango + guardamonte, con sus cortes, en el marco local (z = arriba de la pistola)."""
    zb = P.HEAD_BOT + P.GRIP_LEN * P.D[1]
    front_bot = (P.Y_FRONT_TOP + P.GRIP_LEN * P.D[0], zb)
    rear_bot = (front_bot[0] - P.GRIP_DEPTH_BOT * P.N[0], front_bot[1] - P.GRIP_DEPTH_BOT * P.N[1])
    prof = [
        (P.Y_MIN, P.HEAD_TOP), (P.HEAD_FRONT, P.HEAD_TOP), (P.HEAD_FRONT, P.HEAD_BOT),
        (P.Y_FRONT_TOP, P.HEAD_BOT), front_bot, rear_bot, (P.Y_REAR_TOP, P.HEAD_BOT),
        (P.Y_REAR_TOP - 5, P.HEAD_BOT + 3.5), (P.Y_MIN + 2, P.HEAD_BOT + 9),
    ]
    f = poly_yz(prof, X0)
    f = fillet_at(f, [((P.Y_MIN, P.HEAD_TOP), 5), ((P.HEAD_FRONT, P.HEAD_TOP), 8),
                      ((P.HEAD_FRONT, P.HEAD_BOT), 4), ((P.Y_FRONT_TOP, P.HEAD_BOT), 4),
                      (front_bot, 9), (rear_bot, 14), ((P.Y_REAR_TOP, P.HEAD_BOT), 6),
                      ((P.Y_MIN + 2, P.HEAD_BOT + 9), 3)])
    body = bd.extrude(f, P.W_GRIP, dir=(1, 0, 0))
    # v2: arriba (X1) redondeo; abajo (X0, cara de la cama) chaflan a 45 grados, que imprime sin soporte
    body = bd.fillet(body.edges().filter_by(lambda e: abs(e.center().X - X1) < 0.01), P.TOP_FILLET)
    body = bd.chamfer(body.edges().filter_by(lambda e: abs(e.center().X - X0) < 0.01), P.BED_CHAMFER)
    # v2: sin guardamonte (era un arco flotante a media altura que pedia soporte en toda su longitud)

    # ranura del gatillo (abierta abajo, cerrada adelante)
    half = P.TRIG_W / 2 + P.SLOT_CLEAR
    slot = poly_yz(sn([(-8.5, -6), (-8.5, 12), (8.5, 12), (8.5, -6)]), P.X_GRIP - half)
    body -= bd.extrude(slot, 2 * half, dir=(1, 0, 0))
    # pasador impreso: presion en la mejilla X0, deslizante en la X1, rebaje para la cabeza en X1
    py, pz = P.PIVOT_Y, P.PIVOT_Z
    body -= cyl_along((X0 - 1, py, pz), (1, 0, 0), P.PIN_HOLE_PRESS, P.W_GRIP + 2)
    body -= cyl_along((P.X_GRIP, py, pz), (1, 0, 0), P.PIN_HOLE_SLIP, P.W_GRIP)
    body -= cyl_along((X1 - P.PIN_POCKET_DEPTH, py, pz), (1, 0, 0), P.PIN_POCKET_D, P.PIN_POCKET_DEPTH + 1)
    # bolsillo del FSR + ranura de la cola hacia arriba + ventana al conducto interior
    c = P.face_pt(P.L_FSR)
    body -= cyl_along((P.X_GRIP, c[0] + P.N[0] * 0.01, c[1] + P.N[1] * 0.01), UP, P.FSR_D, P.FSR_DEPTH + 0.01)
    tail = poly_yz(sn([(P.L_FSR, 0.05), (P.L_FSR, -0.8), (9.0, -0.8), (9.0, 0.05)]), P.X_GRIP - P.FSR_TAIL_W / 2)
    body -= bd.extrude(tail, P.FSR_TAIL_W, dir=(1, 0, 0))
    win = poly_yz(sn([(8.5, 0.5), (13.5, 0.5), (13.5, -11), (8.5, -11)]), P.X_GRIP - 4.5)
    body -= bd.extrude(win, 9, dir=(1, 0, 0))
    return body


def handle_corners():
    """Esquinas (y, z) del mango bajo la cabeza: delante arriba, delante abajo, detras abajo, detras arriba."""
    zb = P.HEAD_BOT + P.GRIP_LEN * P.D[1]
    fb = (P.Y_FRONT_TOP + P.GRIP_LEN * P.D[0], zb)
    rb = (fb[0] - P.GRIP_DEPTH_BOT * P.N[0], fb[1] - P.GRIP_DEPTH_BOT * P.N[1])
    return [(P.Y_FRONT_TOP, P.HEAD_BOT), fb, rb, (P.Y_REAR_TOP, P.HEAD_BOT)]


def engraving_local():
    c = handle_corners()
    A = sum(c[i][0] * c[(i + 1) % 4][1] - c[(i + 1) % 4][0] * c[i][1] for i in range(4)) / 2      # centroide del cuadrilatero
    cy = sum((c[i][0] + c[(i + 1) % 4][0]) * (c[i][0] * c[(i + 1) % 4][1] - c[(i + 1) % 4][0] * c[i][1]) for i in range(4)) / (6 * A)
    cz = sum((c[i][1] + c[(i + 1) % 4][1]) * (c[i][0] * c[(i + 1) % 4][1] - c[(i + 1) % 4][0] * c[i][1]) for i in range(4)) / (6 * A)
    txt = bd.Text(P.TXT, font_size=P.TXT_H, font_path=P.FONT, align=(bd.Align.CENTER, bd.Align.CENTER))
    up = (0, -P.D[0], -P.D[1])                      # sube por el mango, hacia la cabeza
    pl = bd.Plane(origin=(X0 + P.TXT_DEPTH, cy, cz), x_dir=up, z_dir=(-1, 0, 0))
    return pl * bd.extrude(txt, P.TXT_DEPTH + 1.0)


def shelf_mount():
    """Base sobre el estante del bracket en U (vista en planta), redondeada como el estante."""
    cx, cy = P.SHELF_C
    x_start = P.PLACE[0] - 12          # dentro de la silueta de la cabeza (no asoma por detras)
    plan = bd.Pos(x_start, P.ARM_Y0) * bd.Rectangle(cx - x_start, P.ARM_Y1 - P.ARM_Y0, align=(bd.Align.MIN, bd.Align.MIN))
    disc = bd.Pos(cx, cy) * bd.Circle(P.SHELF_R)
    clip = bd.Pos(cx - 30, P.ARM_Y0) * bd.Rectangle(60, 60, align=(bd.Align.MIN, bd.Align.MIN))
    plan = plan + (disc & clip)
    # v2: la cara de arriba de la base (z = ARM_TOP) va contra la cama -> chaflan de 45 grados hecho con una
    # extrusion con conicidad (el chaflan por aristas falla en este contorno)
    c = P.BED_CHAMFER
    m = bd.Pos(0, 0, P.ARM_BOT) * bd.extrude(plan, P.ARM_TOP - P.ARM_BOT - c)
    m += bd.Pos(0, 0, P.ARM_TOP - c) * bd.extrude(plan, c, taper=45)
    return m


def grip_body_shape():
    body = LOC * pistol_local()
    body += shelf_mount()
    # conducto del cable del FSR: ventana -> cabeza -> base -> agujero central del estante
    cx, cy = P.SHELF_C
    w0 = P.face_pt(11, -10)
    path = [to_world(P.X_GRIP, w0[0], w0[1]), to_world(P.X_GRIP, 80, -11.5), (P.PLACE[0] - 5, cy, -11.0),
            (cx, cy, -11.0), (cx, cy, P.ARM_BOT - 1)]
    body -= channel(path, 7.0)
    # 4 agujeros guia para M3 desde abajo (atraviesan el estante)
    for x, y in P.SHELF_HOLES:
        body -= cyl_along((x, y, P.ARM_BOT - 0.01), (0, 0, 1), P.PILOT_D, 11)
    # v2: grabado SOMBRA a lo largo del mango, centrado en su costado X0; se lee de la culata hacia la cabeza
    body -= LOC * engraving_local()
    return body


@model
def grip_body():
    body = grip_body_shape()
    body.label = "grip_body"
    body.color = "#5B47E0"
    return body


# ------------------------------------------------------------------ gatillo
def trigger_shape():
    g = P.PAD_TRAVEL * P.L_STOP / P.L_FSR                   # juego del tope de sobrecarrera (v2: pad impreso)
    inner = P.PUCK_T + 0.05                                  # cara interior del gatillo (goma + FSR asomado)
    s0, s1 = P.L_STOP - 3, P.L_STOP + 3
    pad = bezier((27, 7.0), (31, 15.5), (40, 7.5), (53, 13.5), n=24)      # cara del dedo, concava
    pts = ([(-6.5, -6 + P.STOP_CLEAR), (-6.5, 4.0), (-2, 4.6), (4, 7)] + pad +
           [(55.5, 9.5), (55, 5), (54, inner), (s1, inner), (s1, g), (s0, g), (s0, inner),
            (6, inner), (3, -2), (0.5, -6 + P.STOP_CLEAR)])
    f = poly_yz(sn(pts), P.X_GRIP - P.TRIG_W / 2)
    trig = bd.extrude(f, P.TRIG_W, dir=(1, 0, 0))
    trig += cyl_along((P.X_GRIP - P.TRIG_W / 2, P.PIVOT_Y, P.PIVOT_Z), (1, 0, 0), P.TRIG_HUB_D, P.TRIG_W)
    trig -= cyl_along((P.X_GRIP - P.TRIG_W / 2 - 1, P.PIVOT_Y, P.PIVOT_Z), (1, 0, 0), P.PIN_HOLE_TRIG, P.TRIG_W + 2)
    try:
        trig = bd.fillet(trig.edges().filter_by(lambda e: abs(e.center().X - (P.X_GRIP + P.TRIG_W / 2)) < 0.01
                                                   or abs(e.center().X - (P.X_GRIP - P.TRIG_W / 2)) < 0.01)
                         .filter_by(lambda e: e.length > 2.0), 0.6)
    except Exception as exc:  # noqa: BLE001
        print("aviso: gatillo sin redondeo:", exc)
    trig += pad_shape()
    return trig


def pad_shape():
    """Pad sobre el area activa del FSR: ocupa el sitio de la goma de v1, de la cara del gatillo hasta tocar el FSR."""
    top = P.PUCK_T + 0.05                     # cara interior del gatillo
    tip = 0.05                                # cara del FSR (asoma 0,05 mm del mango)
    a, b, ch = P.L_FSR - P.PAD_L / 2, P.L_FSR + P.PAD_L / 2, P.PAD_CH
    prof = sn([(a, top + 0.3), (a, tip + ch), (a + ch, tip), (b - ch, tip), (b, tip + ch), (b, top + 0.3)])
    pad = bd.extrude(poly_yz(prof, P.X_GRIP - P.PAD_W / 2), P.PAD_W, dir=(1, 0, 0))
    return pad


@model
def trigger():
    t = LOC * trigger_shape()
    t.label = "trigger"
    t.color = "#EE6517"
    return t


# ------------------------------------------------------------------ piezas compradas (solo para comprobar)
def puck_shape():
    c = P.face_pt(P.L_FSR, 0.05)
    return cyl_along((P.X_GRIP, c[0], c[1]), (0, P.N[0], P.N[1]), P.PUCK_D, P.PUCK_T)


def fsr_shape():
    c = P.face_pt(P.L_FSR, -P.FSR_DEPTH)
    disc = cyl_along((P.X_GRIP, c[0], c[1]), (0, P.N[0], P.N[1]), 18.3, P.FSR_FILM)
    tail = poly_yz(sn([(P.L_FSR - 8, -0.75), (P.L_FSR - 8, -0.35), (10.5, -0.35), (10.5, -0.75)]), P.X_GRIP - 3.5)
    return disc + bd.extrude(tail, 7, dir=(1, 0, 0))


def screw_shape(base, direction, length, head_d=5.5, head_h=3.0):
    """Tornillo M3 simplificado: cabeza en base, vastago hacia direction."""
    d = bd.Vector(*direction).normalized()
    head = cyl_along(bd.Vector(*base) - d * head_h, d, head_d, head_h)
    return head + cyl_along(base, d, 3.0, length)


def pin_local():
    """Pasador impreso en el marco local, en su sitio: cabeza en el rebaje de X1, punta a 0,3 mm de la cara X0."""
    x_head_bot = X1 - P.PIN_POCKET_DEPTH
    x_tip = X0 + 0.3
    head = cyl_along((x_head_bot, P.PIVOT_Y, P.PIVOT_Z), (1, 0, 0), P.PIN_HEAD_D, P.PIN_HEAD_T)
    shaft = cyl_along((x_tip, P.PIVOT_Y, P.PIVOT_Z), (1, 0, 0), P.PIN_D, x_head_bot - x_tip)
    pin = head + shaft
    tip_edge = pin.edges().filter_by(bd.GeomType.CIRCLE).filter_by(lambda e: abs(e.center().X - x_tip) < 0.01)
    pin = bd.chamfer(tip_edge, P.PIN_TIP_CH)
    # plano para imprimirlo acostado: corta 0,4 mm del vastago (y la cabeza en D) del lado de atras (-N)
    nrm = bd.Vector(0, -P.N[0], -P.N[1])
    cut_c = bd.Vector(P.X_GRIP, P.PIVOT_Y, P.PIVOT_Z) + nrm * (P.PIN_D / 2 - P.PIN_FLAT + 10)
    pin -= bd.Plane(origin=cut_c, x_dir=(1, 0, 0), z_dir=nrm) * bd.Box(60, 60, 20)
    return pin


@model
def pin():
    p = LOC * pin_local()
    p.label = "pasador_gatillo"
    p.color = "#9aa0a8"
    return p


@model
def grip_assembly():
    body = grip_body().shape
    trig = trigger().shape
    fsr = LOC * fsr_shape(); fsr.label = "fsr402"; fsr.color = "#c8a040"
    parts = [body, trig, fsr, pin().shape]
    for i, (x, y) in enumerate(P.SHELF_HOLES):
        s = screw_shape((x, y, P.SHELF_BOT), (0, 0, 1), 12); s.label = f"M3x12_{i}"; s.color = "#888888"
        parts.append(s)
    return bd.Compound(children=parts, label="grip_assembly")


if __name__ == "__main__":
    grip_body()
    trigger()
    pin()
    grip_assembly()
