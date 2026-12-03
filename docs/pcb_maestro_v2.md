# PCB maestro SOMBRA (v1 21-11-2026, v2 24-11-2026)

Placa de **90 × 70 mm** (medida de la perfboard para la que está hecha la base), **una capa de cobre (inferior)**, componentes de orificio pasante, para planchado en casa. Proyecto KiCad 7 editable (esquemático + PCB + bibliotecas propias). Versión vigente: **v2**.

## Entregado
- `sombra_maestro.kicad_pro/.kicad_pcb/.kicad_sch`, `sombra.pretty`, `sombra.kicad_sym`, tablas de bibliotecas.
- `fab/`: cobre 1:1 en PDF (normal y espejado), lado de componentes 1:1, Gerbers (B_Cu, Edge_Cuts, B_Mask, F_Silkscreen, F_Cu_puentes), taladros, esquemático en PDF y vista previa.
- Generado por script (ruteador propio de una capa sobre rejilla de 0,2 mm, luego KiCad para DRC y exportes).

## v2 (24-11-2026): sensores soldados al TCA9548A
- **Los cinco AS5600 van soldados por encima del módulo TCA9548A**, en los canales 2 a 6. Firmware: `CANAL_MUX = {2, 3, 4, 5, 6}`.
- El TCA sigue enchufado con sus dos filas. La fila de canales (SC7…SD2) no tiene pistas y solo sostiene el módulo.
- **Se quitaron J1–J5 (pads 1×4) y sus pistas.**
- **Nuevo J1 "SENSORES"**: bloque de 2×5 pads, abajo a la derecha. Fila de arriba: 5 × 3V3. Fila de abajo: 5 × GND. Ahí se sueldan los cables de alimentación de los AS5600, que no están unidos entre sí.
- Lo demás no cambia (ver v1). JP1 sigue siendo necesario: sin él queda 1 cruce.

## Decisiones (v1, vigentes salvo lo indicado en v2)
- **Agujeros:** 4 × M3 (Ø3,2) en las esquinas, centro a 2,5 mm de cada borde.
- **Módulos en zócalo:** Black Pill (USB-C hacia el borde izquierdo), TCA9548A a la derecha, HC-12 abajo a la izquierda con la antena hacia el borde, DFPlayer arriba a la izquierda.
- **Sin pull-ups ni JST.** FSR y parlante con pads 1×2.
- ~~v1: sensores en pads 1×4, S1..S5 → canales 1, 0, 4, 3, 2.~~ Reemplazado en v2.
- **BUSY del DFPlayer sin conectar.**
- **Un solo puente de cable, JP1 (~8 mm, GND)**, bajo el extremo USB de la Black Pill.
- **C3 (100 nF) debajo del módulo TCA9548A**, entre VIN y GND.
- **Relleno de GND** en el cobre.
- Reglas: señal 0,6 mm, alimentación 1,0 mm, separación 0,4 mm, pads 1,9 mm.

## Pines del STM32 (cambian respecto al firmware del 19-11)
| Función | Pin |
|---|---|
| HC-12 RXD / TXD | PA9 / PA10 (USART1) |
| HC-12 SET | **PA15** (antes PB0) |
| DFPlayer RX (con 1 kΩ) / TX | PA2 / PA3 (USART2) |
| FSR | **PA0**, ADC1_IN0 (antes PA1) |
| I2C1 SCL / SDA | PB6 / PB7 |
| RESET del mux | PB5 |

## Verificado (v2)
- DRC de KiCad: 0 errores de cobre, 0 conexiones faltantes (quedan avisos de serigrafía superpuesta).
- La netlist del esquemático coincide con la de la PCB (15 redes).
- El PDF del cobre mide 90 × 70 mm.

## Por verificar con los módulos reales
- Orden de pines y orientación de la Black Pill, el TCA9548A (CJMCU), el HC-12 y el DFPlayer, vistos desde arriba.
- Altura total bajo la tapa de 24 mm, contando los cables soldados encima del TCA.
- Alineación del USB-C con la ventana de la tapa.
- Que C3 quepa bajo el módulo TCA9548A.
