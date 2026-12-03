# Notas técnicas y decisiones de diseño

Detalles que el enunciado no fijaba, con la decisión adoptada y su motivo.

## Firmware

| Decisión | Motivo |
|---|---|
| Muestreo interno a 200 Hz, salida a 20 Hz | El promedio móvil trabaja sobre más muestras sin aumentar el tráfico serial. |
| Promedio móvil de 16 muestras (80 ms) | Reduce el ruido del ADC del ESP32 (típicamente ±10–30 cuentas en lectura individual) con un retardo menor que el periodo de 2 salidas. |
| `adc_inst` = última conversión individual | Es la lectura «instantánea» literal; permite ver el ruido real frente a la filtrada. |
| `mV` con `analogReadMilliVolts()` promediada | Usa la calibración eFuse de fábrica del ESP32, que corrige parcialmente la no linealidad del ADC. Es una *estimación*, no una medición trazable. |
| Atenuación 11 dB | Necesaria para cubrir 0–3.3 V. El ADC del ESP32 satura cerca de 3.1 V y es poco lineal por debajo de ~150 mV. |
| `Serial.availableForWrite()` antes de escribir | Nunca se envían líneas truncadas y el lazo nunca se bloquea. |
| DTR/RTS en reposo al abrir el puerto | En placas con auto‑reset deja EN=1 / IO0=1 (ejecución normal). |

## Interfaz

| Decisión | Motivo |
|---|---|
| Módulos ES nativos, sin bibliotecas ni CDN | Funciona sin Internet; nada que instalar. Gráficas propias en `<canvas>`. |
| Servidor local en `http://localhost:8402` | Web Serial y los módulos ES exigen un origen http(s); `localhost` es contexto seguro. `iniciar.bat` usa Python o, si no existe, PowerShell (incluido en Windows). |
| La API no expone el nombre `COMx` | Se muestra el puente USB‑UART (p. ej. CP210x [10C4:EA60]). El nombre COM aparece en el selector del navegador al pulsar «Buscar puerto…». |
| Pausar = congelar gráfica y registro, no las lecturas | Las lecturas en vivo, la estabilidad y la estimación siguen activas; el puerto se sigue leyendo para no acumular datos viejos en el buffer. |
| Marca de tiempo por llegada + reparto por periodo nominal | USB entrega las líneas en lotes; se reparten hacia atrás 50 ms entre sí para evitar escalones en la gráfica. |
| Gráfica con diezmado mín/máx por píxel | El costo de dibujo depende del ancho, no del número de muestras: no se degrada en sesiones largas. |
| Registro de adquisición en bloques tipados, límite 1 000 000 filas (~14 h a 20 Hz) | Memoria acotada (~30 MB). Al llegar al límite se avisa y se deja de grabar. |
| Persistencia en `localStorage` + biblioteca con nombre + JSON | Autoguardado de la calibración de trabajo; versiones con nombre; JSON como respaldo permanente. |
| CSV con dos formatos | Excel en configuración regional de Colombia/España espera `;` y coma decimal; Python/MATLAB esperan `,` y punto. |

## Calibración

| Decisión | Motivo |
|---|---|
| Eje X = promedio del ADC **filtrado** durante la ventana de captura | Es la magnitud con menos ruido; la estimación en vivo usa la misma magnitud. |
| σ guardada = desviación estándar muestral (n−1) del ADC filtrado en la ventana | Refleja la estabilidad durante la captura. También se guarda σ del ADC instantáneo. |
| Ventana de captura por defecto 3 s (≈60 muestras), configurable 0.5–60 s | Compromiso entre ruido y deriva (creep) del FSR. |
| Estabilidad: σ ≤ 8 y rango ≤ 30 cuentas en 2 s (configurable) | Valores iniciales razonables para el ADC del ESP32; deben ajustarse al ruido observado. |
| Espera de estabilidad: 1 s estable continuo, máximo 60 s | Evita capturar durante el asentamiento de la masa. |
| Puntos repetidos de la misma masa y serie → un nodo (promedio) | Permite repetir mediciones sin romper la monotonía; la dispersión se reporta en «Repetibilidad». |
| Curva inválida si ADC no crece estrictamente con la masa | Una curva no monotónica no tiene inversa única: no se estima masa y se indica qué puntos fallan. Los datos no se tocan. |
| Aviso (no error) si ΔADC de un tramo < 2σ | El tramo existe pero su resolución es comparable al ruido. |
| Sin extrapolación: fuera de [ADC mín, ADC máx] se muestra «FUERA DE RANGO» | Requisito explícito. |
| Curva combinada solo si histéresis máx. ≤ umbral (5 % del rango por defecto) y el usuario la elige | «No mezclar automáticamente». |
| «Dispersión por ruido (1σ)» = σ de la ventana de estabilidad × sensibilidad local (g/cuenta) | Indica cuánto fluctúa la estimación por ruido. **No** es incertidumbre de medida ni exactitud. |
| Excluir puntos en vez de borrarlos | Permite descartar valores atípicos sin perder la trazabilidad. |
| Números de punto correlativos que no se reutilizan | Trazabilidad: tras borrar el #4, el siguiente sigue siendo #12. «Limpiar todos» reinicia la numeración. |
| Tara temporal solo en memoria | Resta un desplazamiento a la estimación; no se guarda ni se exporta con la calibración. |

## Rango del divisor con 10 kΩ (orientativo)

`V_nodo = 3.3 V · 10 kΩ / (10 kΩ + R_FSR)`

| R_FSR (aprox., hoja de datos FSR402) | V_nodo | Observación |
|---|---|---|
| > 1 MΩ (sin fuerza) | < 33 mV | ADC ≈ 0: zona muerta del ESP32 |
| 100 kΩ | 0.30 V | |
| 10 kΩ | 1.65 V | |
| 2 kΩ | 2.75 V | |
| 1 kΩ | 3.00 V | Cerca de la saturación del ADC (~3.1 V) |
| 250 Ω | 3.22 V | ADC saturado (4095) |

Si la saturación aparece dentro del rango de masas de interés, reducir la resistencia fija (p. ej. 4.7 kΩ o 3.3 kΩ) desplaza la curva hacia fuerzas mayores; si la sensibilidad a masas pequeñas es insuficiente, aumentarla (22–47 kΩ). Cualquier cambio exige una calibración nueva.
