"""Parametros del mango con gatillo FSR (maestro SOMBRA). Unidades mm.

Ensamble original: la base se apoya en la mesa por su cara grande, el brazo sube en +y (pose "vela")
y el eje de la articulacion 5 (giro de muneca) va en y por (x=198.8, z=-15.1). El mango original era
un cilindro que salia hacia -x: el mango nuevo apunta igual (hacia -x), asi el cero y la cinematica
del maestro no cambian. Todo lo que gira con la articulacion 5 y esta cerca de su eje queda en
y >= Y_MIN para no tocar la parte fija de la muneca (todo lo fijo esta en y <= 44).

La pistola se dibuja en un marco LOCAL (x = espesor, y = adelante, z = arriba de la pistola) y se coloca
con PLACE: local z -> mundo +x, local x -> mundo -z, local y -> mundo y.
"""
import math

# --- interfaz con el bracket en U existente (link_perpendicular_body), NO se cambia ---
SHELF_C = (198.8, 63.3)        # centro del estante (disco R20) donde estaba la articulacion 6
SHELF_TOP, SHELF_BOT = -18.6, -23.6
SHELF_R = 20.0
SHELF_HOLES = [(190.8, 55.3), (206.8, 55.3), (190.8, 71.3), (206.8, 71.3)]  # 4 de sus 8 agujeros de 3 mm
SHELF_CENTER_HOLE_D = 15.0     # agujero central del estante: por ahi sale el cable del FSR
Y_MIN = 44.3                   # cabeza del tornillo del eje 5 llega a y=43.8

# --- mano derecha, medida estandar ---
X_GRIP = 0.0                   # plano medio del mango en el marco local
PLACE = (180.0, -18.0)         # (x, z) del mundo donde cae el origen local: cabeza junto al estante
W_GRIP = 30.0                  # ancho del mango (x)
TILT = 15.0                    # inclinacion del mango (la base hacia atras, -y)
GRIP_LEN = 100.0               # largo del mango bajo la cabeza
GRIP_DEPTH_TOP, GRIP_DEPTH_BOT = 46.0, 43.0   # profundidad (perpendicular al eje del mango)
Y_REAR_TOP = 56.0              # cara trasera del mango, arriba (la cola de castor llega hasta Y_MIN)

# --- cabeza y brazo lateral ---
HEAD_TOP, HEAD_BOT = -3.0, -23.0
HEAD_FRONT = 132.0             # deja >= 12 mm de pared delante de la ranura del gatillo y ~2 cm para el dedo
ARM_TOP, ARM_BOT = -3.0, SHELF_TOP     # el brazo y la base van apoyados sobre el estante
ARM_Y0, ARM_Y1 = Y_MIN, 83.3

# --- gatillo y FSR 402 ---
FSR_D, FSR_DEPTH = 19.0, 0.4   # bolsillo del disco (~18,3 mm); MIDE TU SENSOR
FSR_FILM = 0.45                # espesor supuesto del FSR (verificar)
FSR_TAIL_W = 8.0
PUCK_D, PUCK_T = 8.0, 1.0      # v1: goma pegada al gatillo. v2: la sustituye el pad impreso (PUCK_T fija su altura)
PAD_W, PAD_L = 8.0, 10.0       # pad del gatillo sobre el area activa del FSR (Ø12,7): ancho (x, = espesor del gatillo: sin voladizo al imprimirlo de canto) y largo
PAD_CH = 0.4                   # chaflan del borde del pad que toca el FSR
PAD_TRAVEL = 0.20              # recorrido del pad mas alla del contacto antes de que actue el tope de sobrecarrera
L_FSR = 24.0                   # distancia pivote -> centro del FSR (a lo largo de la cara)
L_STOP = 46.0                  # distancia pivote -> tope de sobrecarrera
PUCK_MAX_COMPRESSION = 0.30    # cuanto se deja comprimir la goma antes del tope (ajustable)
TRIG_W = 8.0                   # espesor del gatillo (x)
SLOT_CLEAR = 0.3               # holgura lateral por cara del gatillo en su ranura
# pasador impreso (v2): sustituye al M3x25 con tuerca. Entra a presion en la mejilla de la cama (X0),
# desliza en la otra mejilla y el gatillo gira sobre el. Imprimir acostado sobre su plano (PIN_FLAT).
PIN_D = 5.0                    # vastago del pasador
PIN_HOLE_PRESS = 5.0           # mejilla X0 (cara de la cama): agujero vertical al imprimir, sale ~0,1-0,2 menor -> presion
PIN_HOLE_SLIP = 5.3            # mejilla X1: entra sin forzar
PIN_HOLE_TRIG = 5.4            # gatillo: gira
PIN_HEAD_D, PIN_HEAD_T = 8.6, 2.0
PIN_POCKET_D, PIN_POCKET_DEPTH = 9.2, 2.2   # rebaje de la cabeza en la cara X1 (queda 0,2 mm hundida)
PIN_FLAT = 0.4                 # plano en el pasador para imprimirlo acostado sin soportes
PIN_TIP_CH = 0.5               # chaflan de entrada
TRIG_HUB_D = 10.6              # cubo del gatillo alrededor del pasador (pared 2,6 mm)
STOP_CLEAR = 0.4               # juego del tope de reposo

# --- impresion (v2): el mango se imprime acostado sobre la cara X0 ---
BED_CHAMFER = 2.0              # chaflan a 45 grados en los bordes de la cara de la cama (antes redondeo de 5 mm)
TOP_FILLET = 5.0               # redondeo de los bordes de la cara de arriba (X1)
TXT_H = 13.0                   # altura de letra del grabado a lo largo del mango
TXT_DEPTH = 0.8

# --- tornillos ---
PILOT_D = 2.6                  # M3 autorroscante en PLA/PETG (o 4,0 para insertos M3 de calor)

TXT = "SOMBRA"
FONT = "/usr/share/fonts/truetype/google-fonts/Poppins-Bold.ttf"

# geometria derivada
t = math.radians(TILT)
D = (-math.sin(t), -math.cos(t))        # direccion "hacia abajo" a lo largo de la cara del mango (y, z)
N = (math.cos(t), -math.sin(t))         # normal hacia adelante de la cara frontal (y, z)
Y_FRONT_TOP = Y_REAR_TOP + GRIP_DEPTH_TOP / math.cos(t)
PIVOT_Z = -16.0
PIVOT_Y = Y_FRONT_TOP + (PIVOT_Z - HEAD_BOT) / D[1] * D[0]   # sobre la recta de la cara frontal


def face_pt(s, n=0.0):
    """Punto (y, z) a distancia s del pivote bajando por la cara frontal, desplazado n hacia adelante."""
    return (PIVOT_Y + s * D[0] + n * N[0], PIVOT_Z + s * D[1] + n * N[1])
