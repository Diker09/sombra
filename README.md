# SOMBRA · Brazos maestro–esclavo

Teleoperación de un brazo robótico de 6 grados de libertad (esclavo, tipo SO-101 con servos STS3215) con un **brazo maestro** impreso en 3D que lleva sensores magnéticos de ángulo y un gatillo de fuerza para la pinza. Una **HMI web** con gemelo digital 3D permite mover, monitorear y calibrar el esclavo desde la PC o una tablet.

```
MAESTRO (Black Pill STM32F401)                       ESCLAVO (Black Pill STM32F401)
5× AS5600 ─► TCA9548A ─► I2C1                         USART1 half-duplex 1 Mbps ─► 6× STS3215
FSR402 (gatillo) ─► ADC1                               ▲
        │ trama 50 Hz                                  │ USART2 115200 8N1 (tramas ASCII $…*HH)
        └──── HC-12 (radio) ───────────────────────────┤
                                                       │
                                    PC: backend/server.py (Python, aiohttp) ◄─ WebSocket JSON ─► HMI en el navegador
```

## Contenido del paquete

| Carpeta | Qué hay |
|---|---|
| `01_firmware_micro/esclavo_STM32F401/` | Firmware del esclavo (CMake, STM32CubeMX): bus de servos STS3215, enlace con la HMI, modos, paros y calibración del cero. |
| `01_firmware_micro/maestro_STM32F401/` | Firmware del maestro: lectura de los 5 AS5600 vía TCA9548A, gatillo FSR402, envío por HC-12 y consola USB. **Ver nota abajo: faltan archivos de biblioteca.** |
| `02_pc_HMI/` | Aplicación del PC: `backend/` (servidor Python + emulador), `hmi/` (interfaz web con gemelo 3D en three.js), `pruebas/` (prueba extremo a extremo), `PROTOCOLO.md`, `README.md` con la guía de uso. |
| `03_calibracion_FSR402/` | Banco de calibración del sensor FSR402: firmware Arduino para ESP32 y aplicación web local (Web Serial). |
| `04_diseno_CAD/` | Código fuente CAD (Python/build123d) y STL de los eslabones generativos, el mango con gatillo y la base con tapa. |
| `05_fotos/` | Fotos reales del maestro y del esclavo, renders del CAD, captura de la HMI y una pieza gráfica de las 6 articulaciones. |
| `docs/` | Notas de diseño de las dos PCB (maestro y esclavo, KiCad 7) y la filosofía visual de la presentación. |

## Aplicaciones y herramientas usadas

**Firmware (micro)**
- STM32CubeMX (archivos `.ioc`) y proyecto CMake con `arm-none-eabi-gcc`; editado en Visual Studio Code. HAL de STM32 (STM32Cube FW_F4).
- STM32CubeProgrammer y programador ST-Link para flashear.
- Arduino IDE para el firmware de calibración del FSR402 (ESP32-WROOM-32U).

**PC**
- Python 3.10+ con `aiohttp` y `pyserial` (backend y emulador).
- Navegador Chrome/Edge: HMI (three.js, incluido en `hmi/vendor`) y banco FSR402 (API Web Serial).
- Modelo 3D de partida: SO-ARM100 (MuJoCo, licencia Apache-2.0).

**Diseño mecánico y electrónico**
- Python con build123d / text-to-cad para el CAD paramétrico y la optimización topológica de los eslabones.
- Slicer 3D para PETG (boquilla 0,4 mm, capa 0,2 mm).
- KiCad 7 para las dos PCB (una capa, para planchado).

**Hardware principal:** Black Pill STM32F401 (×2), servos Feetech STS3215 (×6), AS5600 (×5), TCA9548A, FSR402, HC-12, DFPlayer, regulador XL4005 y 7805.

## Cómo ejecutar la parte del PC (sin hardware)

```bash
cd 02_pc_HMI
pip install -r backend/requirements.txt
python backend/server.py --emular        # abrir http://localhost:8000
```

Con el robot: `python backend/server.py --serial COM5` (el puerto del adaptador USB-UART). La guía completa está en `02_pc_HMI/README.md`.

Prueba extremo a extremo (necesita `gcc`, Linux/macOS): `python3 02_pc_HMI/pruebas/test_e2e.py`. Compila el firmware del esclavo en la PC con un bus de servos simulado.

## Cómo compilar el firmware

- **Esclavo:** abrir `01_firmware_micro/esclavo_STM32F401` en VS Code con CMake, preset *Debug*, o abrir `servoserial.ioc` en STM32CubeMX. Los drivers HAL/CMSIS **no se incluyen** (se regeneran con CubeMX o se copian del paquete STM32Cube FW_F4 V1.28.3).
- **Maestro:** abrir `master.ioc` en STM32CubeMX, regenerar el proyecto y copiar encima `Core/` de esta carpeta (ver la nota).

## Estado y limitaciones (lo que sí y lo que no está probado)

- La HMI, el backend y el protocolo se probaron **sin hardware**: emulador y prueba extremo a extremo (53 casos, según el README del HMI). No están probados con el STM32 real, los servos reales ni una tablet física.
- **Teleoperación por HC-12:** el firmware del maestro ya envía la trama, pero el lado del esclavo que la consume figura como *pendiente* en el protocolo.
- Los CAD se verificaron en el modelo 3D; los eslabones del maestro ya están impresos y ensamblados (`foto_real_maestro.png`), falta terminar mango, base y electrónica. Las dos PCB pasaron el DRC de KiCad, pero falta contrastar la disposición de pines con los módulos reales.
- La captura `05_fotos/hmi_simulacion.png` viene del **emulador**, no del robot. `foto_real_*` son fotos del montaje; los demás `.png` son renders del CAD o gráficos.

## Nota: archivos que faltan en el firmware del maestro

`maestro_STM32F401/Core/Src/main.c` incluye `tca9548a.h`, `usb_cdc.h`, `hc12.h` y `usb_device.h`, que no estaban en la carpeta de origen (solo `hc12.c`, `main.c`, `main.h` y `stm32f4xx_hal_msp.c`). Agrega `tca9548a.c/.h`, `usb_cdc.c/.h` y `hc12.h` de tu proyecto antes de subir o entregar, o el maestro no compilará.

## Subir a GitHub

```bash
cd SOMBRA_Proyecto
git init
git add .
git commit -m "SOMBRA: brazos maestro-esclavo"
git branch -M main
git remote add origin https://github.com/<usuario>/<repositorio>.git
git push -u origin main
```

## Licencias

Modelo SO-ARM100: Apache-2.0 (`02_pc_HMI/modelo_original/LICENSE`). three.js: MIT. Fuentes Unbounded, Figtree y JetBrains Mono: OFL.
