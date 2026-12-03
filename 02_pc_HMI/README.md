# SOMBRA · HMI del brazo esclavo SO-101

La HMI es un gemelo digital del brazo que se abre en la tablet. Con los sliders mueves el gemelo, y el STM32 hace que el brazo real repita ese movimiento.

```
Tablet / PC (navegador) ──Wi-Fi──► PC: backend/server.py ──USB-UART──► STM32F401 ──1 hilo, 1 Mbps──► 6× STS3215
                                                                       (USART2 PA2/PA3)      (USART1 PA9)
```

| Carpeta | Qué contiene |
|---|---|
| `hmi/` | Interfaz web: gemelo 3D en verde oliva, sliders, telemetría y avisos |
| `backend/` | Servidor Python que sirve la HMI y habla con el STM32 por puerto serie |
| `firmware_stm32/` | Proyecto STM32 **completo**, listo para compilar, con los cambios de SOMBRA |
| `pruebas/` | Prueba extremo a extremo sin hardware |
| `PROTOCOLO.md` | Tramas PC ↔ STM32 y HMI ↔ backend |

---

## 1. Requisitos

- **PC:**
  - Python 3.10 o posterior.
  - Un adaptador USB-UART de 3,3 V (CH340, CP2102 o FT232).
- **Firmware:** tu proyecto `servoserial` (CMake + VS Code / STM32CubeIDE) y tu programador (ST-Link).
- **Tablet:** Chrome en Android, conectada a la **misma red Wi-Fi** que la PC. No necesita internet: las fuentes y three.js van incluidos.

Instala las dependencias de Python una sola vez:

```bash
pip install -r backend/requirements.txt
```

---

## 2. Firmware del STM32

### 2.1 Compilar `firmware_stm32` (proyecto completo)

`firmware_stm32/` es una copia completa de tu proyecto `servoserial`: CMake, drivers HAL/CMSIS, startup y linker script. Lleva aplicados los cambios de SOMBRA y compila por sí sola. Tu proyecto original no se modifica.

1. **Copiar la configuración de VS Code:** copia la carpeta `.vscode` de tu proyecto `servoserial` dentro de `firmware_stm32`. La herramienta remota no puede escribir en `.vscode`. Sin ella, VS Code puede usar otro CMake.
2. **Abrir el proyecto:** en VS Code, *File → Open Folder…* y elige `SOMBRA_HMI\firmware_stm32`.
3. **Configurar:** elige el preset **Debug**. Si ya lo habías abierto antes y falló, usa *CMake: Delete Cache and Reconfigure*.
4. **Compilar:** pulsa *Build*. Se genera `firmware_stm32\build\Debug\servoserial.elf`, además de `.hex` y `.bin`. Ocupa ≈ 36 KB de flash (14 %).
5. **Flashear:** flashea el `.elf` con tu ST-Link, como siempre.

> La carpeta `test/` es solo para las pruebas en la PC. CMake no la compila para el STM32.

**Alternativa:** copiar los cambios a tu proyecto original. Copia sobre `servoserial` estos archivos, respetando las rutas:

| Archivo | Cambio |
|---|---|
| `Core/Src/main.c` | Configura los 6 servos y llama a `hmi_link_poll()`. Quita la demo que movía los servos 1 y 2. **`CAMBIAR_ID` queda en 0.** USART2 pasa a 115200. |
| `servoserial.ioc` | USART2 a 115200, para que CubeMX no lo devuelva a 9600 al regenerar. |
| `Core/Src/librerias/SerialServo.c/.h` | Añade `Voltage` y `Load` a `ReadFeedback`. Son 4 líneas marcadas con `// SOMBRA`. |
| `Core/Src/librerias/brazo_config.c/.h` | **Nuevo.** Tu tabla de IDs y límites en grados, la velocidad y los tiempos de seguridad. |
| `Core/Src/librerias/hmi_link.c/.h` | **Nuevo.** Protocolo con la HMI, modos excluyentes, retención, paro y sobretemperatura. |
| `Core/Src/librerias/hmi_port.h`, `hmi_port_stm32.c` | **Nuevo.** Conecta `hmi_link` con tu librería SerialServo y con la UART2 por interrupción. |
| `Core/Src/librerias/calibracion.c/.h` | **Nuevo.** Calibración del cero que dispara la HMI (§2.4). `SerialServo` gana `ReadRegister()`, marcada con `// SOMBRA`. |

Tu `CMakeLists.txt` ya compila todo lo que hay en `Core/Src/librerias`, así que no hay que editarlo.

> ⚠️ Tu `main.c` anterior tenía `CAMBIAR_ID 1`. Si se flashea así con los 6 servos conectados, el servo 1 pasa a ser el ID 6 y quedan dos servos con el mismo ID. La versión nueva lo deja en **0**.

### 2.2 Cableado del enlace con la PC

| Adaptador USB-UART | Black Pill |
|---|---|
| TX | **PA3** (USART2 RX) |
| RX | **PA2** (USART2 TX) |
| GND | GND (tierra común con la fuente de los servos) |

El bus de servos no cambia: PA9 en half-duplex a 1 Mbps, con fuente propia para los servos.

### 2.3 Dónde se cambia cada cosa (`brazo_config.c` y `brazo_config.h`)

| Qué | Valor actual | Dónde |
|---|---|---|
| IDs, límites y recorrido físico | Base ID 1 → pinza ID 6, en grados (tabla de abajo) | `JOINTS[]` |
| Grados ↔ pasos | `grados = DIR·(pasos − ZERO)·360/4096`. `ZERO = 2048` en los seis (tras calibrar, §2.4), `DIR = +1` | `ZERO_TICKS[]` y `DIR[]` |
| Velocidad | `SERVO_SPEED 680` pasos/s = **59,8 °/s** (requisito SOMBRA: ≤ 60 °/s) | `brazo_config.h` |
| Seguridad | Retención y paro (§5) | `brazo_config.h` |

Límites de trabajo y recorrido físico (medido el 2026-11-02, con el cero de cada articulación en 2048):

| ID | Articulación | Límites de trabajo | Recorrido físico medido |
|---|---|---|---|
| 1 | shoulder_pan | −100° a 100° | −115,8° a 121,8° |
| 2 | shoulder_lift | −66° a 67° | −69,7° a 70,9° |
| 3 | elbow_flex | −93° a 95° | −96,2° a 98,0° |
| 4 | wrist_flex | −80° a 73° | −100,3° a 76,9° |
| 5 | wrist_roll | −142° a 170° | −145,3° a 189,5° |
| 6 | gripper | −5° a 90° | −37,5° a 93,5° |

Los límites de trabajo quedan unos 3° dentro de cada tope. Donde el recorrido físico no alcanza lo que pedía la tabla original, manda el físico: shoulder_lift no llega a ±80°, elbow_flex no llega a 130°, wrist_flex no llega a +80°, wrist_roll no llega a −170° y gripper no llega a 95°.

- El STM32 **nunca ordena fuera de los límites de trabajo**. Además envía sus límites a la HMI, así que la tabla de `brazo_config.c` es la que manda.
- Si un servo lee una posición fuera de su recorrido físico (±5°), el cero está mal calibrado. El STM32 no le envía órdenes y avisa a la HMI. Esto evita que el servo vaya por el lado equivocado contra el tope mecánico.
- `DIR = +1` en los seis es coherente con tus mediciones. Si una articulación gira al revés, pon `DIR = -1`.

### 2.4 Calibrar el cero (desde la HMI, sin monitor serie)

**Por qué:** el STS3215 en modo posición solo va de 0 a 4095 pasos y no puede cruzar de 4095 a 0. Si el cero físico de una articulación está cerca de un extremo, el recorrido cruza ese punto y el servo se detiene (el ID 1 se paraba en −45,7°). Al calibrar, la pose que tú elijas como 0° pasa a leer **2048 pasos**, el centro del servo, y el recorrido queda dentro de 0–4095.

**Calibra los seis antes de usar HMI → Robot.** Con un servo sin calibrar, las órdenes no corresponden a la pose real y el servo puede chocar contra un tope.

1. Programa el firmware, arranca el backend y abre la HMI.
2. Pulsa **Calibración**. Aparece un aviso: los 6 servos quedarán **sin torque** y el brazo puede caer. Sujétalo y pulsa **Soltar torque y calibrar**.
3. Cada articulación tiene una tarjeta con los **pasos crudos** que lee el servo, en vivo, y una barra de 0 a 4095 con la marca del centro (2048).
4. Lleva una articulación a la pose que quieras como 0° y pulsa **Fijar 0 aquí**. La tarjeta pasa a «Cero fijado · antes → 2048». También puedes poner todo el brazo en su pose de 0 y usar **Fijar 0 en los seis** (pide confirmación).
5. Mueve la articulación a sus dos topes. La banda violeta de la barra muestra el recorrido visto, y la tarjeta avisa si toca el paso 0 o el 4095. En ese caso, fija el 0 en otra pose, más cerca del centro del recorrido: el aviso indica a cuántos grados está.
6. Abre **Límites medidos para brazo_config.c**. Copia las líneas con el botón Copiar y pégalas en `JOINTS[]`, con `ZERO_TICKS = 2048` en los seis.
7. Sal de la calibración eligiendo otro modo. El STM32 vuelve a poner torque y **retiene la pose en la que dejaste el brazo**.

**Si el servo se detiene antes de tiempo:** la tarjeta muestra los límites de ángulo guardados en el propio servo (registros 0x09 y 0x0B). Si no son 0–4095, recortan el giro; el botón **Restablecer a 0–4095** los corrige.

**Seguridad en este modo:**
- La HMI no puede ordenar posiciones, y solo una HMI calibra a la vez.
- Si esa HMI se desconecta o deja de responder 1 s, el backend envía PARO: el brazo se retiene con torque.
- El PARO también funciona aquí.

**Cómo lo hace:**
- El STM32 escribe 128 en el registro de torque (0x28), el método de Feetech para fijar la posición actual como 2048.
- Si el servo no queda en 2048 ± 8 pasos, escribe directamente el registro de corrección (0x1F), probando los dos signos. Si ninguno funciona, restaura el valor original y la tarjeta marca «Falló».

**Sin probar en tus servos:** verifica el resultado con la lectura en vivo. Apaga y enciende la fuente de los servos: en la pose de 0° deben seguir leyendo ≈ 2048.

Con `python server.py --emular` la pantalla funciona, pero los pasos y el movimiento «a mano» son simulados y quedan marcados como EMULADOR.

---

## 3. Ejecutar

### Con el robot

```bash
cd backend
python server.py --serial COM5          # Windows: mira el COM en el Administrador de dispositivos
python server.py --serial /dev/ttyUSB0  # Linux
```

### Sin hardware

```bash
python server.py --emular
```

Todo aparece marcado como **EMULADOR**. Solo se emula la posición. Voltaje, temperatura y corriente salen como «—», porque no se inventan.

### Abrir la HMI

El backend imprime dos direcciones:

```
SOMBRA HMI  ->  PC: http://localhost:8000   |   tablet: http://192.168.1.23:8000
```

- **PC:** abre la primera.
- **Tablet:** abre la segunda en Chrome, en la misma Wi-Fi. Para usarla a pantalla completa, en el menú elige «Añadir a pantalla de inicio».
- **Si la tablet no carga:** permite Python en el Firewall de Windows (redes privadas) o abre el puerto 8000.

No abras `index.html` con doble clic: la HMI necesita el backend.

---

## 4. Uso

### Los tres modos son excluyentes

Solo manda una fuente a la vez:

| Modo | Quién manda | El robot |
|---|---|---|
| **Simulación** | Los sliders mueven **solo el gemelo** | Queda en espera, con su posición retenida |
| **HMI → Robot** | La HMI, solo después de pulsar **Habilitar** | Replica el gemelo a ≤ 60 °/s |
| **Teleoperación** | El maestro por HC-12 (*pendiente en el firmware*) | La HMI solo monitorea |
| **Calibración** | Nadie ordena: los servos quedan sin torque para moverlos a mano (§2.4) | Sin torque hasta salir del modo |

Un modo se da por activo solo cuando **el STM32 lo confirma**. Mientras tanto, el botón parpadea en ámbar.

### Para mover el brazo real

1. Elige **HMI → Robot**.
2. Pulsa **Habilitar**. La orden arranca en la posición real, así que el brazo no salta.
3. Mueve los sliders o escribe los grados.

### Cómo leer la pantalla

**Gemelo 3D:**
- Verde oliva sólido: posición **real** (o simulada, en modo Simulación).
- Violeta translúcido: posición **ordenada**.

**Fila de cada articulación:**
- **Ordenada**: el valor que enviaste.
- **Real**: el valor que reporta el servo, con su origen (`SIM`, `HW` o `EMU`).
- **Marca oliva sobre el slider**: la posición real.
- **Δ**: el error de seguimiento. Se pone verde cuando es ≤ 2°, el criterio de aceptación de la presentación.

**Telemetría:** posición (en grados y en pasos), voltaje (V), temperatura (°C, con barra hasta el límite de 70 °C) y corriente (mA) de cada servo, con la antigüedad del dato. Un servo que no responde se marca en rojo.

**Barra de estado:** backend, puerto, frecuencia de posición (unos 25 Hz), tiempo desde el último paquete y número de tramas inválidas.

**PARO:** congela el brazo **con torque**, para que no caiga, y lo pasa a **PARADA SEGURA**. Para seguir, pulsa **Rearmar**.

**Tema:** el botón de la luna alterna entre claro y oscuro.

---

## 5. Seguridad (implementada en el STM32)

| Evento | Reacción |
|---|---|
| HMI → Robot sin tramas de la PC durante 200 ms | **Retención**: congela en la posición actual |
| … durante 2 s | **Parada segura** |
| Teleoperación sin tramas del maestro durante 100 ms / 2 s | Retención / parada segura |
| Temperatura > 70 °C | Libera **solo ese servo** y pasa a parada segura. No se puede rearmar mientras siga caliente. |
| La HMI que tiene el mando deja de responder 1 s | El backend envía PARO |
| Una orden fuera de límites | Se recorta al límite, en el backend y en el STM32 |
| Un servo lee fuera de su recorrido físico (cero mal calibrado) | Ese servo no recibe órdenes. Aviso `Posición fuera del recorrido físico` |

**El PARO de la HMI es por software.** Mantén un paro físico que corte la alimentación de los servos.

El tiempo de detención (meta < 200 ms) todavía no está medido en el brazo real.

---

## 6. Ajustar el gemelo 3D

El modelo 3D es el SO-ARM100 de MuJoCo y su cero no coincide necesariamente con el de tus servos. En `hmi/config/brazo.json`, cada articulación tiene:

```
"twin": {"offset": -90, "sign": 1}     →   ángulo_modelo = sign · (grados_motor + offset)
```

Para ajustarlo:
1. Pon el brazo real en una pose conocida.
2. Compárala con el gemelo.
3. Corrige `offset` y `sign` de cada articulación.
4. Recarga la página.

Esto **solo afecta al dibujo**. Las órdenes y los valores numéricos no cambian.

---

## 7. Pruebas

```bash
python3 pruebas/test_e2e.py     # Linux/macOS, requiere gcc
```

La prueba compila `hmi_link.c` + `brazo_config.c` en la PC con un bus de servos **simulado** (`firmware_stm32/test/host_sim.c`). Luego lo conecta al backend por un puerto serie virtual y comprueba 53 casos: límites, 60 °/s, retención, paro, sobretemperatura, protección de calibración, modo Calibración, exclusión de mando y emulador.

**Lo que no está probado:** el firmware en el STM32 real, el adaptador USB-UART, los servos reales ni la tablet física.

---

## 8. Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| `STM32: Puerto cerrado` | COM equivocado, o el puerto está abierto en otro programa (monitor serie, CubeIDE). |
| `Sin tramas` con el puerto abierto | TX/RX cruzados mal, falta GND común, o el firmware sigue a 9600 y hay que flashear la versión nueva. |
| Un servo «no responde» | ID distinto del de la tabla, cable del bus o alimentación de los servos. |
| La tablet no abre la página | No está en la misma Wi-Fi o el firewall bloquea el puerto 8000. |
| El gemelo no coincide con el brazo | Ajusta `twin` en `brazo.json` (§6). |
| `Posición fuera del recorrido físico` | Ese servo no está calibrado o se calibró en otra pose. Calíbralo (§2.4). |
| Un servo se detiene antes de su límite | Su recorrido cruza el paso 0/4095 o sus límites de ángulo no son 0–4095: calibra el cero (§2.4). |

## Licencias

- Modelo SO-ARM100: Apache-2.0 (`modelo_original/LICENSE`).
- three.js: MIT.
- Fuentes Unbounded, Figtree y JetBrains Mono: OFL (`hmi/vendor/fonts/LICENSE-OFL.txt`).
