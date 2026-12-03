# Maestro SOMBRA: eslabones con celosía generativa (14-11-2026)

Rediseño de los dos eslabones largos del brazo maestro. Unidades en mm, coordenadas del ensamble original.

## Qué cambia
- **`eslabon_hombro_codo`** (antes `link_shoulder_to_elbow`) y **`eslabon_codo_muneca`** (antes `link_elbow_to_wrist`).
- **Silueta en hoja:** los dos extremos son idénticos al original (disco de Ø40 y cuello de 25 mm). El eslabón se ensancha solo en el centro, hasta 37 y 39 mm.
- **Celosía generativa:** sale de una optimización topológica 2D (SIMP) de la planta, con el cubo del rotor empotrado y carga lateral y axial en el otro extremo. Los nudos coinciden con las ranuras del pasacables y el soporte de la banda elástica.
- **Nervio perimetral** de 3,2 × 5 mm por la cara inferior. Forma un canal para los cables y muere en rampa de 45° junto a cada articulación.
- **Detalles para PETG negro:** chaflán de 0,6 mm en la cara superior, de 0,8 mm en los vaciados por debajo y de 1 mm en el nervio, más una línea grabada de 0,8 × 0,4 mm que sigue el contorno.

## Qué no cambia
- **Los housings:** `encoder_housing` y `bearing_housing` no se tocaron.
- **Las interfaces:** agujeros, doble D del rotor, buje, tetones de centrado del encoder, ranuras del pasacables y bayoneta de la banda elástica se copian del original por operación booleana.
- **Espesor de la placa:** 5 mm, con la cara superior en el mismo plano.
- **Los brackets en L** (`link_perpendicular_body` y `link_perpendicular_base`): quedan casi ocultos entre los housings y su forma la dictan ellos.

## Impresión (PETG, boquilla de 0,4)
- **Orientación:** los STL ya vienen con la cara superior contra la cama. Sin soportes.
- **Ajustes sugeridos:** capa de 0,2 mm, 4 perímetros, 5 capas sólidas arriba y abajo, 40 % de relleno. Con estos espesores la pieza queda casi maciza.
- **Acabado:** una placa PEI texturizada da el mejor aspecto en negro, porque la cara de la cama es la más visible.
- **Tamaño:** 130 × 40 × 10 mm y 175 × 40 × 10 mm. Caben en la cama de 256 mm.

## Filamento (estimado, no laminado)
| Pieza | Volumen | PETG (1,27 g/cm³) | Filamento de 1,75 mm |
|---|---|---|---|
| eslabon_hombro_codo | 18,2 cm³ | 23 g | 7,6 m |
| eslabon_codo_muneca | 23,7 cm³ | 30 g | 9,9 m |
| **Los dos eslabones** | 41,9 cm³ | **53 g** | **17,4 m** |

Contando purga y falda, reserva unos 60 g. El resto de piezas impresas del maestro suma unos 480 g con 3 perímetros y 20 % de relleno (mango al 30 %), así que el maestro completo ronda los 530 g, unos 175 m. Es un cálculo por cáscara más relleno, con un margen de ±20 %.

## Comprobaciones hechas (solo en el CAD, no en físico)
- **Interfaces:** todos los cilindros verticales del original (agujeros, buje, doble D) están en el nuevo con el mismo radio y posición. En el cubo del rotor y en el disco prensado no falta ni sobra material (diferencia menor de 0,01 mm³).
- **Interferencias:** ningún solape nuevo con las piezas vecinas. Los que aparecen ya estaban en el CAD original (tornillos, rotor, soporte de la banda).
- **Recorrido:** articulación 2 igual al original (−98° a +106°). Articulación 3 conserva la pose de reposo (+140°) y pierde 2° en el extremo opuesto (−164° frente a −166°), plegada sobre la base.
- **Pared mínima de la celosía:** 2,3 mm.
- **STL:** estancos.

## Pendiente o a tener en cuenta
- No se imprimió ni se probó el montaje.
- La optimización es 2D y de rigidez. No es un cálculo de resistencia.
- El disco del extremo del rotor ahora tiene una ventana, que deja a la vista la cara del `bearing_housing`.
- El chaflán de 0,6 mm recorre también el borde del disco prensado y deja una junta en V con el `bearing_housing`.

## Regenerar
```
python3 fuente_cad/src/topo.py       # celosía (unos 2 min); escribe holes_*.json
python3 fuente_cad/src/links.py      # sólidos
python3 fuente_cad/src/check.py      # interfaces e interferencias
python3 fuente_cad/src/sweep.py      # recorrido de las articulaciones
python3 fuente_cad/src/export.py     # STEP, STL y ensamble
```
Necesita build123d, numpy, scipy, scikit-image, trimesh, shapely y manifold3d, además de las piezas del ensamble original en `brep/`. Los parámetros están en `common.py`.
