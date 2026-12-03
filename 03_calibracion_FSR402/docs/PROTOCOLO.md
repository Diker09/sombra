# Protocolo serial FSR402-DAQ v1

Enlace: **USB‑Serial, 115200 baudios, 8 bits, sin paridad, 1 bit de parada, sin control de flujo.**
Sentido: ESP32 → computador (unidireccional). El computador no envía comandos.

## Líneas de datos

Una línea por medición, ~20 líneas/s (periodo nominal 50 ms):

```
<adc_inst>,<adc_filt>,<mV>\n
```

| Campo      | Tipo           | Rango     | Significado |
|------------|----------------|-----------|-------------|
| `adc_inst` | entero decimal | 0 – 4095  | Última conversión ADC de GPIO34 (12 bits, atenuación 11 dB). |
| `adc_filt` | entero decimal | 0 – 4095  | Promedio móvil de las últimas 16 conversiones (muestreo interno 200 Hz → ventana 80 ms), redondeado. |
| `mV`       | entero decimal | 0 – 3600* | Tensión del nodo de medición: promedio móvil de 16 lecturas `analogReadMilliVolts()` (corregidas con la calibración eFuse del ESP32). |

\* El validador acepta hasta 3600 mV como margen; físicamente el nodo nunca supera la alimentación de 3.3 V.

Ejemplo: `1842,1839,1485`

- Separador: coma. Sin espacios, sin signo, sin decimales.
- Terminador: `\n` (la interfaz tolera `\r\n`).
- Longitud máxima de una línea de datos: 64 caracteres.

## Líneas informativas

Comienzan con `#`. El firmware envía una sola al arrancar:

```
# FSR402-DAQ v1.0.0 fields=adc_inst,adc_filt,mv rate=20Hz ma=16 pin=GPIO34
```

La interfaz muestra el identificador en la barra superior y no la usa como dato.

## Validación en la interfaz (`app/js/protocol.js`)

Una línea se acepta solo si tiene exactamente 3 campos enteros dentro de rango.
Cualquier otra cosa (mensajes del bootloader al reiniciar, líneas truncadas,
ruido) se descarta y se contabiliza en «Líneas OK / rech.»; la última línea
rechazada aparece en *Monitor → Diagnóstico del enlace*.

Al conectar es normal ver 1–3 líneas rechazadas: son los mensajes de arranque
del ROM del ESP32 (`ets Jun 8 2016…`, `rst:0x1…`).

## Sincronización firmware ↔ interfaz

| Parámetro          | Firmware (`fsr402_daq.ino`) | Interfaz (`protocol.js`) |
|--------------------|-----------------------------|--------------------------|
| Baudios            | `SERIAL_BAUD = 115200`      | `PROTOCOL.baudRate = 115200` |
| Campos             | `"%u,%u,%u\n"`              | `fieldCount = 3` |
| Rango ADC          | `analogReadResolution(12)`  | `adcMax = 4095` |
| Frecuencia nominal | `REPORT_PERIOD_US = 50000`  | `nominalRateHz = 20` |
| Prefijo info       | `"# ..."`                   | `infoPrefix = '#'` |

Si se modifica el formato en el firmware, debe actualizarse `protocol.js` y este documento.
