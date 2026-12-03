/*
 * brazo_config.h — configuracion del brazo esclavo (SOMBRA).
 * Unico lugar donde se cambian IDs, limites y velocidades.
 */
#ifndef BRAZO_CONFIG_H_
#define BRAZO_CONFIG_H_
#include <stdint.h>

#define N_JOINTS 6

typedef struct {
    uint8_t     id;        /* ID del STS3215 en el bus */
    const char *name;      /* nombre que muestra la HMI */
    float       min_deg;   /* limite inferior (grados de motor) */
    float       max_deg;   /* limite superior (grados de motor) */
    float       fis_min;   /* recorrido fisico medido: tope inferior (grados) */
    float       fis_max;   /* recorrido fisico medido: tope superior (grados) */
} JointCfg;

/* La tabla de articulaciones y la calibracion estan en brazo_config.c */
extern const JointCfg JOINTS[N_JOINTS];
extern const int16_t  ZERO_TICKS[N_JOINTS];   /* pasos que corresponden a 0 grados */
extern const int8_t   DIR[N_JOINTS];          /* +1 / -1: sentido de giro */

/* Velocidad maxima de cada servo: 680 pasos/s = 59.8 grados/s (requisito SOMBRA: <= 60 grados/s). */
#define SERVO_SPEED        680
#define SERVO_ACC          50     /* 0-254, igual que tu main.c original */

/* Seguridad (requisitos de la presentacion, seccion "Parada segura") */
#define TEMP_MAX_C         70     /* sobretemperatura -> se libera SOLO ese servo y PARADA SEGURA */
#define PC_HOLD_MS         200    /* modo HMI: sin tramas del PC -> retencion (congelar) */
#define PC_STOP_MS         2000   /* modo HMI: sin tramas del PC -> parada segura */
#define MASTER_HOLD_MS     100    /* teleoperacion: sin tramas del maestro -> retencion */
#define MASTER_STOP_MS     2000   /* teleoperacion: sin tramas del maestro -> parada segura */

/* Tiempos de telemetria (diseno; ajustables) */
#define TEL_PERIOD_MS      40     /* lee los 6 servos y envia posiciones: 25 Hz */
#define STATUS_PERIOD_MS   100
#define RETRY_EVERY        10     /* un servo que no responde se reintenta cada 10 ciclos */

/* Proteccion de calibracion: si un servo lee una posicion fuera de su recorrido fisico
 * (fis_min/fis_max) mas esta tolerancia, el cero esta mal calibrado: no se le envian ordenes. */
#define RANGO_TOL_DEG      5

#define FW_VERSION_DEFAULT "0.3"
#endif
