# Maestro SOMBRA: mango v2 (19-11-2026)

Cambios sobre el mango con gatillo FSR de `MAESTRO_GATILLO.zip`. La interfaz con el bracket en U (estante, 4 agujeros M3, agujero central del cable) y la cinemática no cambian.

## Qué cambia
- **Pasador impreso** (`pasador_gatillo`): sustituye al M3x25 con tuerca.
  - Vástago de Ø5 mm, cabeza de Ø8,6 × 2 mm, largo total 29,5 mm.
  - Entra por la cara de la cabeza, desliza en esa mejilla (agujero de Ø5,3), el gatillo gira sobre él (agujero de Ø5,4) y queda **a presión** en la mejilla del grabado (agujero de Ø5,0).
  - La cabeza queda en un rebaje de Ø9,2 × 2,2 mm, 0,2 mm hundida. La punta queda 0,3 mm por dentro de la cara del grabado.
  - El cubo del gatillo pasa de Ø9 a Ø10,6 para dejar 2,6 mm de pared.
- **Grabado SOMBRA:** ahora va a lo largo del mango, centrado en su costado, y se lee de la culata hacia la cabeza. Letra de 13 mm (56 × 9 mm de grabado), 0,8 mm de profundidad. Queda entero dentro de la cara plana.
- **Pad del gatillo:** un relieve de 8 × 10 mm sobre el área activa del FSR (Ø12,7), en el sitio del disco de goma de v1, que ya no hace falta.
  - En reposo toca el FSR sin precarga.
  - El tope de sobrecarrera actúa cuando el pad ha avanzado 0,2 mm (`PAD_TRAVEL`).
- **Menos voladizos** (mango impreso sobre la cara del grabado):
  - Se quitó el guardamonte, que era un arco flotante a media altura y pedía soporte en toda su longitud.
  - Los bordes de la cara de la cama pasan de redondeo de 5 mm a chaflán de 45° (2 mm), igual en la base que apoya en el estante.
  - Los bordes de la cara de arriba conservan el redondeo de 5 mm.
  - El área con más de 45° de voladizo baja de 2420 a 935 mm². Lo que queda son puentes cortos: el techo de la ranura del gatillo (8,6 mm de luz), el conducto del cable (Ø7) y el fondo de las letras.

## Impresión (PETG)
| Pieza | Orientación (ya viene así en el STL) | Soportes | Ajustes | Filamento aprox. |
|---|---|---|---|---|
| `mango_pistola_v2` | Cara del grabado contra la cama | No | 4 perímetros, 30 % de relleno | 113 g |
| `gatillo_v2` | De canto | No | 4 perímetros, 100 % (es casi todo pared) | 5 g |
| `pasador_gatillo` | Acostado sobre su plano de 0,4 mm | No | 100 % de relleno, capa de 0,12–0,16 mm | 1 g |

Imprime dos pasadores: si el primero entra flojo o muy duro, el segundo sirve para comparar.

## Montaje del pasador
1. Mete el gatillo en su ranura y alinea los agujeros.
2. Empuja el pasador desde la cara de la cabeza (la opuesta al grabado).
3. Los últimos milímetros entran a presión. Apriétalo con una prensa pequeña o un tornillo de banco, no a martillazos.
4. **Si entra flojo**, una gota de pegamento de cianoacrilato en la punta (sin que llegue al gatillo).
5. **Si no entra**, pasa una broca de 5 mm a mano por el agujero de la cara del grabado.
6. Comprueba que el gatillo gira libre. Si roza, pasa una broca de 5,5 mm por su agujero.

## Comprobado solo en el CAD (no impreso)
- Pasador con el mango: ajuste nominal 0 en la mejilla de presión. En la impresión el agujero suele salir 0,1–0,2 mm menor, que es lo que da la presión.
- Pasador con el gatillo: 0,2 mm de holgura radial.
- Gatillo con el mango en reposo: 0,3 mm por cara, sin solape.
- Pad con el FSR: contacto en reposo. El tope actúa a ~0,19 mm de avance del pad.
- Grabado dentro de la cara plana, centrado (±0,7 mm).
- Los tres STL son estancos.

## A tener en cuenta
- Un pad rígido sobre el FSR da una lectura más brusca que la goma de v1, porque el FSR casi no se comprime. Si quieres una respuesta más progresiva, pega encima del pad una lámina de goma o espuma fina y baja `PUCK_T` en lo que mida.
- El agujero de presión depende de tu impresora. Si cambia mucho, ajusta `PIN_HOLE_PRESS` en `params.py`.
- Sin guardamonte, el gatillo queda más expuesto a golpes.
- El redondeo de 0,6 mm de los bordes del gatillo no se aplica (tampoco se aplicaba en v1).

## Regenerar
```
PYTHONPATH=fuente python3 fuente/export.py      # STEP y STL orientados
PYTHONPATH=fuente python3 fuente/check_fit.py   # holguras, pad, grabado
```
`fuente/cad.py` es un sustituto mínimo del decorador `@model` de text-to-cad, para que `grip.py` corra con build123d solo. Con text-to-cad instalado, borra `cad.py` y usa `cad run grip.py`.
