# FSR402 · Banco de caracterización con ESP32

Sistema experimental de adquisición y calibración de un sensor de fuerza resistivo
**FSR402** con un **ESP32‑WROOM‑32U** clásico, comunicación **exclusivamente USB‑Serial**
e interfaz local en Chrome/Edge mediante la API **Web Serial**.

> **Instrumento experimental, no certificado.** El FSR402 es no lineal, presenta
> histéresis y deriva bajo carga constante. Las masas estimadas son válidas solo
> dentro del rango calibrado y para el montaje con el que se calibró.

---

## 1. Estructura del proyecto

```
fsr402-calibracion/
├── iniciar.bat                 Inicia la aplicación (Windows)
├── iniciar.sh                  Inicia la aplicación (Linux / macOS)
├── firmware/
│   └── fsr402_daq/
│       └── fsr402_daq.ino      Firmware Arduino para el ESP32
├── app/                        Aplicación web local (sin dependencias externas)
│   ├── index.html              Estructura de la interfaz
│   ├── css/styles.css          Estilos
│   └── js/
│       ├── main.js             Controlador: une todos los módulos y la interfaz
│       ├── serial.js           Comunicación Web Serial (puertos, lectura, desconexión)
│       ├── protocol.js         Definición y validación del protocolo serial
│       ├── processing.js       Buffers, estadística, estabilidad, registro de adquisición
│       ├── capture.js          Captura de un punto de calibración (ventana configurable)
│       ├── calibration.js      Modelo, curva por tramos, validación, histéresis, repetibilidad
│       ├── charts.js           Gráficas en canvas (señal vs tiempo, curva de calibración)
│       ├── views.js            Tablas y mensajes
│       ├── exporter.js         Exportación CSV/JSON e importación
│       ├── storage.js          Persistencia en el navegador (localStorage)
│       └── ui.js               Utilidades de interfaz (avisos, diálogos, formato)
├── tools/
│   ├── server.py               Servidor local (Python, biblioteca estándar)
│   └── server.ps1              Servidor local alternativo (PowerShell, sin instalar nada)
├── tests/
│   └── test_core.mjs           Pruebas de protocolo, procesamiento y calibración (Node.js)
└── docs/
    ├── PROTOCOLO.md            Especificación del protocolo serial
    └── NOTAS_TECNICAS.md       Decisiones de diseño y rango del divisor
```

## 2. Conexión eléctrica

```
   ESP32 3V3 ──────[ FSR402 ]──────┬──────► GPIO34  (ADC1_CH6)
                                   │
                                [ 10 kΩ ]
                                   │
   ESP32 GND ──────────────────────┘
```

- Alimentar el divisor **solo desde 3V3**, nunca desde 5V/VIN. Así el nodo nunca supera 3.3 V.
- GPIO34 es solo entrada, pertenece al ADC1 (compatible con cualquier uso futuro de radio, que aquí no se usa).
- El FSR402 no tiene polaridad.
- La placa se alimenta y comunica por el mismo cable USB.

## 3. Cargar el firmware al ESP32

**Arduino IDE 2.x**

1. *Archivo → Preferencias → URLs adicionales de gestor de placas*:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
2. *Herramientas → Placa → Gestor de placas*: instalar **esp32 by Espressif Systems** (2.0.x o 3.x; ambas compatibles).
3. Abrir `firmware/fsr402_daq/fsr402_daq.ino`.
4. *Herramientas → Placa*: **ESP32 Dev Module**.
5. *Herramientas → Puerto*: el COM del ESP32. Si no aparece, instalar el driver del puente USB‑UART de su placa (CP210x de Silicon Labs o CH340 de WCH).
6. Pulsar **Subir**. Si se queda en `Connecting.....`, mantener pulsado **BOOT** hasta que empiece a escribir.
7. Verificación opcional: *Monitor Serie* a **115200** → deben verse líneas como `1842,1839,1485` ~20 veces por segundo. **Cierre el Monitor Serie** antes de usar la aplicación (el puerto solo puede tenerlo abierto un programa).

## 4. Iniciar la aplicación

- **Windows:** doble clic en `iniciar.bat`. Usa Python si está instalado; si no, el servidor PowerShell incluido en Windows. Se abre `http://localhost:8402`.
- **Linux/macOS:** `./iniciar.sh`.
- Use **Google Chrome** o **Microsoft Edge** de escritorio. Firefox y Safari no tienen Web Serial.
- No abra `index.html` con doble clic (`file://`): Web Serial y los módulos requieren `http://localhost`.
- La ventana del servidor debe quedar abierta mientras use la aplicación. No se necesita Internet.

## 5. Seleccionar el puerto COM

1. Conecte el ESP32 por USB.
2. Pulse **Buscar puerto…**. Chrome/Edge muestra su selector con los nombres reales, p. ej. *CP2102 USB to UART Bridge Controller (COM5)*. Elija el del ESP32 y pulse *Conectar* en el selector.
3. El puerto queda autorizado y aparece en la lista como *Silicon Labs CP210x [10C4:EA60]* (la API no deja a la página leer el nombre «COMx», solo el modelo del puente USB).
4. Pulse **Conectar**. El indicador *Enlace* se pone verde, la *Tasa* muestra ≈ 20 Hz y el *Firmware* muestra `FSR402-DAQ v1.0.0`.
5. En sesiones posteriores el puerto ya aparece en la lista; basta con **Conectar**.

Estados del indicador: gris = desconectado · ámbar = conectando o *conectado sin datos* (firmware no cargado / baudios distintos) · verde = recibiendo · rojo = conexión perdida (cable retirado).

## 6. Calibración desde cero

1. **Montaje:** fije el FSR402 sobre una superficie rígida y plana. Use un disco o «puck» rígido algo menor que el área activa (área activa Ø 12,7 mm; disco Ø ≈ 10 mm) para que la carga se reparta siempre igual. El soporte de las masas forma parte del montaje: decida si se incluye o no en la masa y mantenga el criterio.
2. **Conectar** y observar la pestaña *Monitor*: sin carga, el ADC debe estar cerca de 0 y el indicador de estabilidad en *ESTABLE*. Ajuste el criterio en *Datos y configuración* si el ruido de su placa es mayor.
3. Pestaña **Calibración**. Serie **Carga ↑**. Ventana de captura: 3 s. Deje marcada *Esperar estabilidad*.
4. **Registrar cero:** sin carga, pulse *Registrar cero* y confirme. Espera a que la lectura sea estable y promedia la ventana.
5. **Masas crecientes:** coloque la primera masa conocida, escriba su valor en gramos y pulse **Registrar punto** (o Enter). No toque el montaje hasta que la barra termine. Repita con masas crecientes. Recomendado: 8–12 masas distribuidas en el rango de interés, más densas en la zona baja donde el FSR es más no lineal.
6. **Serie de descarga (histéresis):** al llegar a la masa máxima, cambie a **Descarga ↓** y registre las **mismas masas** en orden decreciente, terminando con *Registrar cero*.
7. **Repetibilidad:** repita algunas masas (retirar y volver a colocar) en la misma serie. Se promedian en un nodo y su dispersión aparece en *Histéresis y repetibilidad*.
8. **Revisar la curva:** los mensajes bajo la gráfica indican si la curva es válida, si hay puntos no monotónicos, lecturas repetidas, saturación o puntos inestables. Use *Editar* para corregir una masa mal escrita o excluir un punto atípico; los valores ADC medidos no son editables.
9. **Estimar:** con una curva válida, el panel *05 Masa estimada* muestra la masa por interpolación lineal por tramos, con el tramo usado y la dispersión por ruido. Fuera del rango calibrado aparece **FUERA DE RANGO**. Elija en *Estimar con* la curva de carga o de descarga; la combinada solo se habilita si la histéresis es menor que el umbral.
10. **Tara temporal:** con un recipiente sobre el sensor, *Tara* resta su masa estimada. No modifica la calibración ni se guarda.
11. **Guardar y exportar** (pestaña *Datos y configuración*): *Guardar calibración actual* (navegador), *Calibración completa · JSON* (respaldo recuperable con *Importar JSON*), *Puntos de calibración · CSV* y *Datos de adquisición · CSV*.

## 7. Pruebas físicas recomendadas

| # | Prueba | Resultado esperado |
|---|---|---|
| 1 | Medir con multímetro entre GPIO34 y GND, sin carga y apretando el FSR con fuerza | ≈ 0 V sin carga; nunca más de 3.3 V |
| 2 | Monitor Serie de Arduino a 115200 | Líneas `n,n,n` a ~20 Hz, sin texto adicional (salvo la línea `#` del arranque) |
| 3 | Conectar en la aplicación | Enlace verde, tasa 19–21 Hz, rechazadas solo 1–3 al inicio |
| 4 | Presionar el FSR con el dedo | ADC sube y baja en la gráfica; la filtrada sigue a la instantánea con menos ruido |
| 5 | Comparar *Tensión nodo* con el multímetro | Diferencia típica < 50–100 mV (el ADC del ESP32 no es de precisión) |
| 6 | Sin carga 60 s en el Monitor | Ruido visible en la instantánea; la filtrada estable → ESTABLE |
| 7 | Masa constante 2–5 min | Observar la deriva (creep): ADC sube lentamente. Define una ventana de captura realista |
| 8 | Presionar con mucha fuerza | Si ADC ≥ 4090 aparece el aviso de saturación → considere reducir la resistencia fija |
| 9 | Desconectar el cable USB durante la adquisición | Enlace rojo «Conexión perdida», aviso, captura en curso cancelada; al reconectar, *Conectar* funciona de nuevo |
| 10 | Abrir el Monitor Serie de Arduino y luego conectar desde la aplicación | Mensaje claro de puerto en uso |
| 11 | Calibrar, registrar la misma masa 3 veces | Repetibilidad con n = 3 y σ en cuentas y en gramos |
| 12 | Carga y descarga completas | Tabla de histéresis con ΔADC y error equivalente |
| 13 | Masa conocida **no usada** en la calibración, dentro del rango | La estimación indica el error real del sistema en ese punto (validación independiente) |
| 14 | Exportar JSON, *Limpiar todos*, *Importar JSON* | Se recuperan todos los puntos con su numeración |
| 15 | Recargar la página | La calibración de trabajo sigue ahí (autoguardado) |

## 8. Pruebas de software

```
node tests/test_core.mjs
```

Prueba el validador del protocolo, el ensamblado de líneas fragmentadas, la estadística, el
criterio de estabilidad, la captura, la interpolación por tramos, el rechazo de extrapolación,
la detección de curvas no monotónicas y de lecturas repetidas, la histéresis, la repetibilidad
y la importación/exportación. Durante el desarrollo la interfaz completa se probó además en
Chrome con un puerto serie simulado (conexión, captura de 11 puntos, edición, exportación,
importación, pausa, pérdida del dispositivo y reconexión) sin errores de consola y sin ninguna
petición fuera de `localhost`.

## 9. Limitaciones conocidas

- El ADC del ESP32 es ruidoso y poco lineal en los extremos (< 150 mV y > 3.1 V).
- La curva depende de la superficie, del área de contacto, de la temperatura y del tiempo de carga. Recalibre si cambia el montaje.
- `R_FSR estimada` usa la tensión nominal (3300 mV) y la resistencia nominal (10 000 Ω) configuradas en *Datos*; mida ambas con un multímetro para mejorarla.
- Los datos del navegador quedan asociados a `http://localhost:8402`; borrar los datos de navegación los elimina. Exporte el JSON como respaldo.
