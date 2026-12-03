# PCB esclavo SOMBRA (v1 15-11-2026, v2 24-11-2026)

Versión vigente: **v2**.
- Placa de **100 × 50 mm**, una capa de cobre (inferior), componentes de orificio pasante, para planchado.
- Proyecto KiCad 7 editable: esquemático, PCB y bibliotecas propias.
- Generado con el mismo flujo que el maestro: ruteador propio de una capa, luego KiCad para el DRC y los exportes.

## v2: decisiones
- **Sin agujeros de montaje y sin paro de emergencia en la placa** (decisión del usuario; el paro se cablea por fuera).
- **7805 alimentado desde los 12 V** (antes desde 7,4 V), para que la lógica no se reinicie cuando caen los servos. Necesita disipador; la pestaña mira al borde inferior.
- **C5 ahora va soldado:** 1000 µF 16 V, Ø10 mm, paso 5 mm, en el riel de servos.
- **C1:** 10 µF 25 V, a la entrada del 7805.
- **Retorno de los servos:** J2 G → C5 − → IN− del XL4005 y J1 −, por pistas de 2,4 mm. No pasa por la Black Pill.
- **Anchos:** 7,4 V y retorno 2,4 mm; 12 V 2,0 mm; 5 V 1,0 mm; 3V3 0,8 mm; señales 0,6 mm.
- **Separación y relleno:** separación mínima 0,4 mm y relleno de GND. Sin puentes de cable.
- **R1 (4,7 kΩ, pull-up del bus)** va debajo de la Black Pill, entre A9 y 3V3.
- **Ubicación:**
  - XL4005 arriba a la izquierda: IN a la derecha, OUT a la izquierda, − arriba, + abajo.
  - Black Pill arriba a la derecha, con el USB-C hacia el borde derecho.
  - HC-12 abajo a la derecha, con la antena hacia la izquierda.
  - J1 (12 V) abajo al centro; J2 (servos) abajo a la izquierda; 7805 abajo a la derecha.

## Pines (sin cambios respecto a la v1; no hay que tocar el firmware)
| Función | Pin de la Black Pill | Conecta a |
|---|---|---|
| Bus de servos (USART1_TX, half-duplex) | PA9 | J2 D, con R1 a 3V3 |
| USART2_TX | PA2 | RXD del HC-12 |
| USART2_RX | PA3 | TXD del HC-12 |
| SET del HC-12 | PB0 | SET |

## BOM v2
| Ref | Componente |
|---|---|
| U1 | Black Pill F401 + 2 headers hembra 1×20 |
| U2 | HC-12 + header hembra 1×5 |
| U3 | Módulo XL4005 + 4 pines macho (pads a 40 × 17 mm) |
| U4 | 7805 TO-220 + disipador |
| J1 | Bornera 2 pines 5,08 mm (+ izquierda, − derecha) |
| J2 | JST XH 3 pines vertical (G, V, D de izquierda a derecha) |
| R1 | 4,7 kΩ |
| C1 | 10 µF 25 V |
| C2 | 100 µF 16 V |
| C3 | 100 nF |
| C5 | 1000 µF 16 V Ø10 mm |

## Verificado (v2)
- DRC de KiCad: 0 errores de cobre y 0 conexiones faltantes. Quedan avisos de serigrafía.
- La netlist del esquemático coincide con la de la PCB (9 redes).

## Verificar en las placas reales antes de fabricar
1. **XL4005:** con IN a la derecha, los dos − arriba y los dos + abajo.
2. **Black Pill,** con el USB a la derecha. Fila superior desde el USB: B12, B13, B14, B15, A8, A9… Fila inferior desde el USB: 5V, G, 3V3, B10…
3. **HC-12:** SET, TXD, RXD, GND, VCC de arriba abajo, con la antena a la izquierda.
4. **Cable del servo:** orden G, V, D, y sentido del conector XH.
5. **Disipador del 7805:** que quepa en la caja.

## Riesgos conocidos
- Toda la corriente de los servos pasa por un solo conector XH (unos 3 A por contacto).
- El 7805 desde 12 V disipa unos 7 V × la corriente de la lógica (unos 0,2 A → 1,4 W): sin disipador se calienta mucho.
