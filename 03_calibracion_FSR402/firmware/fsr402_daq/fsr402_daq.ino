/*
 * =====================================================================
 *  FSR402-DAQ  —  Firmware de adquisición para ESP32-WROOM-32U (clásico)
 *  Framework: Arduino para ESP32 (núcleo 2.0.x y 3.x)
 * =====================================================================
 *
 *  FUNCIÓN
 *    Lee el divisor de tensión FSR402 / 10 kΩ en GPIO34 (ADC1_CH6),
 *    aplica un promedio móvil y envía por USB‑Serial una línea CSV por
 *    medición a ~20 muestras/s. Toda la calibración, interpolación,
 *    almacenamiento y visualización se hace en el computador.
 *
 *  CIRCUITO (alimentado SOLO desde 3V3, nunca desde 5 V)
 *
 *        3V3 ──[ FSR402 ]──┬──► GPIO34 (nodo de medición)
 *                          │
 *                       [ 10 kΩ ]
 *                          │
 *        GND ──────────────┘
 *
 *    Vout = 3.3 V · R / (R + R_FSR)  →  0 V ≤ Vout < 3.3 V siempre:
 *    el GPIO nunca puede recibir más que la tensión de alimentación del
 *    propio ESP32.
 *
 *  PROTOCOLO SERIAL  (115200 8N1, ver docs/PROTOCOLO.md)
 *    Línea de datos  : <adc_inst>,<adc_filt>,<mV>\n      ej. 1842,1839,1485
 *       adc_inst  entero 0–4095  muestra instantánea (última conversión)
 *       adc_filt  entero 0–4095  promedio móvil de las últimas MA_WINDOW muestras
 *       mV        entero         tensión estimada del nodo (promedio móvil de
 *                                analogReadMilliVolts, corregida con eFuse)
 *    Línea de info   : comienza con '#'. Solo se envía al arrancar.
 *                      La interfaz las ignora para la adquisición.
 *
 *  NOTAS
 *    - Muestreo interno a 200 Hz, salida a 20 Hz. El promedio móvil de
 *      16 muestras cubre 80 ms (< periodo de salida de 50 ms × 2).
 *    - Con atenuación de 11 dB el ADC del ESP32 satura cerca de 3.1 V
 *      (4095). Si eso ocurre con mucha fuerza, reducir la resistencia fija.
 *    - Sin Wi‑Fi, sin Bluetooth, sin servidor: el firmware no incluye
 *      ninguna de esas bibliotecas.
 */

#include <Arduino.h>

// ---------------------------------------------------------------- Configuración
static const uint8_t  PIN_FSR            = 34;      // ADC1_CH6, solo entrada
static const uint32_t SERIAL_BAUD        = 115200;
static const uint32_t SAMPLE_PERIOD_US   = 5000;    // 200 Hz muestreo interno
static const uint32_t REPORT_PERIOD_US   = 50000;   // 20 Hz salida serial
static const uint8_t  MA_WINDOW          = 16;      // muestras del promedio móvil
static const char     FW_ID[]            = "FSR402-DAQ";
static const char     FW_VERSION[]       = "1.0.0";

// ---------------------------------------------------------------- Promedio móvil
// Buffer circular con suma acumulada: O(1) por muestra.
struct MovingAverage {
  uint16_t buf[MA_WINDOW];
  uint32_t sum   = 0;
  uint8_t  idx   = 0;
  uint8_t  count = 0;

  void push(uint16_t v) {
    if (count < MA_WINDOW) {
      count++;
    } else {
      sum -= buf[idx];
    }
    buf[idx] = v;
    sum += v;
    idx = (idx + 1) % MA_WINDOW;
  }
  // Resultado redondeado al entero más cercano.
  uint16_t value() const {
    if (count == 0) return 0;
    return (uint16_t)((sum + count / 2) / count);
  }
};

static MovingAverage maAdc;
static MovingAverage maMv;
static uint16_t lastRaw = 0;
static uint32_t tSample = 0;
static uint32_t tReport = 0;

// ---------------------------------------------------------------- Setup
void setup() {
  Serial.begin(SERIAL_BAUD);

  pinMode(PIN_FSR, INPUT);           // GPIO34 no tiene pull-up/pull-down internos
  analogReadResolution(12);          // 0 … 4095
  analogSetAttenuation(ADC_11db);    // rango útil ≈ 0.15 – 3.1 V

  // Pre-llenar los filtros para que la primera línea ya sea coherente.
  for (uint8_t i = 0; i < MA_WINDOW; i++) {
    lastRaw = (uint16_t)analogRead(PIN_FSR);
    maAdc.push(lastRaw);
    maMv.push((uint16_t)analogReadMilliVolts(PIN_FSR));
    delayMicroseconds(500);
  }

  // Línea informativa (prefijo '#'): identifica firmware y formato.
  Serial.printf("# %s v%s fields=adc_inst,adc_filt,mv rate=20Hz ma=%u pin=GPIO%u\n",
                FW_ID, FW_VERSION, MA_WINDOW, PIN_FSR);

  tSample = micros();
  tReport = tSample;
}

// ---------------------------------------------------------------- Loop
void loop() {
  const uint32_t now = micros();

  // 1) Muestreo interno a 200 Hz (aritmética sin signo: segura ante desborde de micros()).
  if ((uint32_t)(now - tSample) >= SAMPLE_PERIOD_US) {
    tSample += SAMPLE_PERIOD_US;
    // Si el lazo se retrasó mucho (p. ej. buffer serie lleno), resincroniza.
    if ((uint32_t)(now - tSample) >= SAMPLE_PERIOD_US * 4) tSample = now;

    lastRaw = (uint16_t)analogRead(PIN_FSR);
    maAdc.push(lastRaw);
    maMv.push((uint16_t)analogReadMilliVolts(PIN_FSR));
  }

  // 2) Reporte a 20 Hz: una línea CSV por medición.
  if ((uint32_t)(now - tReport) >= REPORT_PERIOD_US) {
    tReport += REPORT_PERIOD_US;
    if ((uint32_t)(now - tReport) >= REPORT_PERIOD_US * 4) tReport = now;

    char line[32];
    const int n = snprintf(line, sizeof(line), "%u,%u,%u\n",
                           (unsigned)lastRaw,
                           (unsigned)maAdc.value(),
                           (unsigned)maMv.value());
    // Solo se escribe si cabe completa: nunca se envían líneas truncadas
    // y el lazo nunca se bloquea esperando al puerto.
    if (n > 0 && Serial.availableForWrite() >= n) {
      Serial.write((const uint8_t *)line, (size_t)n);
    }
  }
}
