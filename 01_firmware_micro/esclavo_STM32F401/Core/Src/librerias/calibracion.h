/*
 * calibracion.h — calibracion del cero de los STS3215 (SOMBRA). La dispara la HMI (pantalla
 * "Calibracion", comando CAL de PROTOCOLO.md); no hace falta monitor serie.
 */
#ifndef CALIBRACION_H_
#define CALIBRACION_H_
#include <stdbool.h>
#include <stdint.h>
#include "hmi_port.h"

/* Fija la pose ACTUAL del servo como 2048 pasos (0 grados). Deja el torque apagado.
 * Devuelve r->ok. Bloquea unos 200 ms. */
bool calibracion_servo(uint8_t id, cal_res_t *r);

/* Lee el offset guardado (0x1F) y los limites de angulo (0x09, 0x0B) del servo. false si no responde. */
bool calibracion_info(uint8_t id, int *offset, int *lmin, int *lmax);

/* Escribe los limites de angulo del servo (0x09, 0x0B) = 0..4095. Devuelve true si la lectura posterior lo confirma. */
bool calibracion_unlimit(uint8_t id);

#endif
