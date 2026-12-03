# Maestro SOMBRA: mango con gatillo FSR 402 y base con tapa

Fuente paramétrica (build123d + text-to-cad). Unidades en mm, con las coordenadas del ensamble original.

## Qué cambia respecto al CAD original
- **Se quitó:**
  - La articulación 6 completa: AS5600, rotor, rodamiento 608, carcasas y tornillos.
  - El mango cilíndrico, con su `handle_base`, sus tornillos y el `link_tooltip`.
- **Se conserva sin cambios:** el bracket en U de la articulación 5 (`link_perpendicular_body`), su eje y sus tornillos. Las 5 articulaciones con AS5600 quedan igual.
- **`mango_pistola`:** una sola pieza.
  - Se atornilla **sobre** el estante del bracket con 4 M3x12 desde abajo, en los agujeros de 3 mm en cuadro de 16 mm.
  - El mango apunta hacia −x, como el original, así el cero de la articulación 5 no cambia.
- **`gatillo`:**
  - Pivota en un M3x25 con tuerca.
  - Su cara interior lleva pegado un disco de goma de Ø8 × 1 mm, que presiona el centro del FSR 402.
  - El FSR va en un rebaje de Ø19 × 0,4 mm en la cara frontal del mango. Su cola sube por una ranura hasta una ventana.
- **Conducto de Ø7 para el cable del FSR:** va por dentro del mango y sale por el agujero central del estante, cerca del eje 5.
- **Tope de sobrecarrera:** la goma se puede comprimir como máximo 0,3 mm (`PUCK_MAX_COMPRESSION`).
- **Tope de reposo:** tiene 0,4 mm de juego.
- **`base_con_entrada_cables`:** es la base original más un rebaje de 19 × 6 mm en la pared baja del compartimento, para que entren los cables del brazo. Si ya imprimiste la base original, puedes hacer ese rebaje con una cuchilla en vez de reimprimirla.
- **`tapa_base`:**
  - Mide 24 mm de alto y lleva el grabado SOMBRA.
  - Tiene una ventana USB-C de 12,5 × 7 mm para la Black Pill, más el arco de entrada de cables.
  - Se fija con 4 tornillos M2 autorroscantes en los agujeros de 2 mm de la base (M2x10).

## Medidas que hay que verificar antes de imprimir (supuestos)
| Parámetro | Valor | Dónde |
|---|---|---|
| Diámetro total del FSR 402 | 18,3 mm (rebaje de Ø19) | `params.py` `FSR_D` |
| Espesor del FSR | 0,45 mm | `FSR_FILM` |
| Ancho de la cola del FSR | 8 mm de ranura | `FSR_TAIL_W` |
| Disco de goma | Ø8 × 1,0 mm | `PUCK_D`, `PUCK_T` |
| Agujeros guía M3 en el mango | Ø2,6 (autorroscante). Para insertos de calor M3, cambia a 4,0 | `PILOT_D` |
| Altura del USB-C de la Black Pill | placa perforada en los postes + zócalo hembra de 8,5 mm | `base.py` `USB_Y`, `USB_X` |
| Medidas de la mano | mano derecha estándar: mango de 100 mm, profundidad 46 → 43 mm, ancho 30 mm, inclinación 15° | `params.py` |

## Impresión (FDM, PLA o PETG)
- **mango_pistola:** acostado sobre el costado del grabado (cara plana contra la cama). Solo necesita soporte (de tipo árbol) bajo el guardamonte. Usa 4 perímetros o más y 30 % de relleno.
- **gatillo:** de canto, sin soportes.
- **tapa_base:** boca abajo (el grabado contra la cama).
- **base:** como la original.

## Comprobaciones hechas (solo en el CAD, no en físico)
- **Interferencias** en el ensamble completo:
  - Las únicas son las roscas de los tornillos, que son intencionales.
  - Hay 3 solapes que ya existían en el CAD original (`base_connector` con su encoder, rodamiento y un tornillo).
- **Holguras medidas:**
  - Gatillo con el mango: 0,3 mm.
  - Pasador con el gatillo: 0,2 mm.
  - Goma con el FSR: contacto sin precarga.
- **Giro de la articulación 5:** lo que gira y queda detrás del plano y = 44,3 está a 114 mm o más del eje. No toca la muñeca.
- **Pendiente:** no se probó la ergonomía, ni la rigidez, ni que la Black Pill quede alineada con la ventana.

## Regenerar
```
cad run cad/src/grip.py      # mango, gatillo y su ensamble
cad run cad/src/base.py      # base y tapa
cad model export <id> archivo.step / archivo.stl --tolerance 0.04
python3 ensamble/build_grip.py   # arma maestro_gatillo_fsr402.step (necesita original.step y los STEP exportados)
python3 ensamble/verify_grip.py  # interferencias
```
