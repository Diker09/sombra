# Protocolo SOMBRA v0.3: HMI ↔ backend ↔ STM32

```
Tablet ──WebSocket JSON──► PC backend/server.py ──serie 115200 8N1──► STM32F401 (USART2) ──1 Mbps──► 6× STS3215
                                                                          ▲ HC-12 (maestro, solo en TELEOP; pendiente)
```

## 1. PC ↔ STM32 (ASCII)

Formato de trama: `$CAMPO,CAMPO,...*HH\n`.
- `HH` = XOR en hexadecimal de los bytes entre `$` y `*`.
- Los ángulos van en **décimas de grado de motor**, según la tabla de `brazo_config.c`.

### PC → STM32

| Trama | Efecto | Condición |
|---|---|---|
| `MODE,IDLE\|MANUAL\|TELEOP\|CAL` | Retiene la posición actual, deshabilita y cambia de modo. Desde `STOP` es el **rearme**. | Rechazada (`ERR,TEMP`) si un servo sigue a más de 70 °C |
| `ARM,1` / `ARM,0` | Habilita / deshabilita las órdenes de la HMI. En ambos casos el objetivo pasa a ser la posición real. | Solo en MANUAL |
| `T,seq,d1,…,d6` | Objetivos en décimas de grado (`-` = sin cambio). Se recortan a los límites. Responde `ACK,seq`. | MANUAL y habilitado |
| `STOP` | **Parada segura**: retiene la posición con torque. Solo sale con `MODE`. | Siempre |
| `HB` | Latido. El backend lo envía cada 50 ms en MANUAL. | — |
| `HELLO` | Pide la identificación y los límites. | — |
| `CAL,id` | Fija la pose actual del servo como 2048 pasos (`id` 0 = los seis). Responde `CALR`. Bloquea ~0,2 s por servo. | Solo en CAL |
| `INFO,id` | Lee offset (0x1F) y límites de ángulo (0x09/0x0B). Responde `SVI`. | Solo en CAL |
| `LIM,id` | Escribe los límites de ángulo del servo = 0..4095. Responde `SVI`. | Solo en CAL |

### STM32 → PC

| Trama | Contenido | Frecuencia |
|---|---|---|
| `HELLO,versión,n` | Identificación | Al arrancar y al recibir `HELLO` |
| `L,i,id,nombre,min_dd,max_dd` | Límites de cada articulación | Junto con `HELLO` |
| `S,modo,habilitado,máscara,retención,sobretemp` | Modo ∈ IDLE/MANUAL/TELEOP/STOP. Máscara (hex) = servos que responden. | 10 Hz |
| `P,d1,…,d6` | Posición real de los 6 servos en décimas de grado (`-` = no responde) | 25 Hz |
| `J,i,id,pasos,dd,vel,carga,dV,°C,mA` | Telemetría completa de un servo, rotando entre los seis | 25 Hz (cada servo ≈ 4 Hz) |
| `J,i,id,-` | El servo no respondió | — |
| `K,r1,…,r6` | Pasos **crudos** de cada servo (`-` = no responde) | 25 Hz, solo en CAL |
| `CALR,id,antes,después,off_antes,off_después,método,ok` | Resultado de `CAL`. Método `128`, `OFF` o `-`. `ok` = quedó en 2048 ± 8. `antes` = −1 si el servo no respondió. | Por cada `CAL` |
| `SVI,id,offset,lmin,lmax` / `SVI,id,-` | Datos del servo | Por cada `INFO` / `LIM` |
| `ACK,seq` | Orden `T` aplicada | — |
| `ERR,código[,dato]` | `HOLD`, `WD`, `MHOLD`, `MWD`, `TEMP`, `NOAUTH`, `CKS`, `FMT`, `LEN`, `CMD`, `ARG` | — |
| `ERR,RANGE,id,dd` | El servo lee una posición fuera de su recorrido físico (cero mal calibrado). No recibe órdenes hasta que vuelva a su recorrido. | Una vez, al salir del recorrido |

### Reglas del STM32

El STM32 es quien decide quién manda.

| Modo | Comportamiento |
|---|---|
| **TELEOP** | Solo aplica `hmi_link_master_targets()`. Rechaza `T`. |
| **MANUAL** | Solo aplica `T` si está habilitado. Ignora al maestro. |
| **IDLE** | Nadie manda. La posición se retiene. |
| **CAL** | Nadie manda. Torque **libre** en los seis servos. Acepta `CAL`, `INFO` y `LIM`; rechaza `T`. Sin tiempos de pérdida de enlace: el backend envía `STOP` si la HMI deja de responder. Al salir con `MODE` se retiene la pose. |
| **STOP** | Nadie manda. La posición se retiene. Solo sale con `MODE`. |

Pérdida de tramas de la fuente que manda:

| Tiempo sin tramas | MANUAL (PC) | TELEOP (maestro) |
|---|---|---|
| Retención | 200 ms | 100 ms |
| STOP | 2 s | 2 s |

Velocidad: cada `Sync_write` lleva `SERVO_SPEED` = 680 pasos/s (59,8 °/s).

Si un servo supera 70 °C, se libera su torque y el STM32 pasa a STOP.

Si un servo lee fuera de su recorrido físico (`fis_min`/`fis_max` de `brazo_config.c`, ±5°), sus órdenes se descartan y se envía `ERR,RANGE`. Un servo sin lectura válida tampoco recibe órdenes.

Todos los tiempos están en `brazo_config.h`.

## 2. HMI ↔ backend (WebSocket `/ws`, JSON)

### HMI → backend

| Mensaje | Uso |
|---|---|
| `{"t":"hb"}` | Latido, cada 250 ms |
| `{"t":"set_mode","mode":"IDLE"\|"MANUAL"\|"TELEOP"}` | Cambiar de modo |
| `{"t":"arm","on":true\|false}` | Habilitar / deshabilitar |
| `{"t":"target","deg":[grados\|null ×6]}` | Objetivos en grados (`null` = sin cambio) |
| `{"t":"stop"}` | Paro |
| `{"t":"cal","id":0\|1..6}` | Fijar el cero (solo el dueño de la calibración, en modo CAL confirmado) |
| `{"t":"cal_reset","id":0\|1..6}` | Reiniciar el recorrido visto |
| `{"t":"cal_limits","id":1..6}` | Restablecer los límites de ángulo del servo a 0–4095 |

### Backend → HMI

- `{"t":"state", …}` cada 100 ms.
- `{"t":"error","msg":…}` cuando rechaza una orden.

Campos de `state`:

| Campo | Contenido |
|---|---|
| `link` | Estado del puerto, si es emulado, versión de firmware, `rate_hz`, `bad`, `age_ms` |
| `mcu` | Modo, habilitado, máscara, retención y sobretemperatura **confirmados por el STM32** |
| `you_own` / `other_owns` | Qué HMI tiene el mando |
| `joints` | Límites efectivos (`src: "stm32"` o `"config"`) |
| `reported` | Grados reales, o `null` si el dato tiene más de 1 s |
| `ordered` | Última orden aceptada |
| `servos` | Pasos, grados, V, °C, mA y antigüedad de cada servo |
| `cal` | Solo en CAL: `raw` (pasos), `min`/`max` (recorrido visto), `res` (resultados de `CAL`), `info` (offset y límites de cada servo), `you_own` / `other_owns` |
| `events` | Últimos eventos |

### Validaciones del backend

- Solo una HMI puede tener el mando.
- Los valores deben ser numéricos y finitos, y se recortan a los límites.
- Si la HMI con el mando pasa 1 s sin latido o se desconecta, envía `STOP`.
