/*
 * calibracion.c — calibracion del cero de los STS3215 (SOMBRA).
 *
 * Deja la pose actual de un servo leyendo 2048 pasos (el centro) para que su recorrido no cruce
 * el paso 0/4095, que el STS3215 en modo posicion no puede cruzar.
 * Metodo 1: escribir 128 en el registro de torque (0x28): "la posicion actual pasa a ser 2048" (Feetech).
 * Metodo 2 (respaldo): escribir el registro de correccion de posicion (0x1F). Como no se ha verificado
 *   el signo en este servo, se prueban los dos y se comprueba la lectura; si ninguno funciona se
 *   restaura el valor original.
 */
#include <stdlib.h>
#include <string.h>
#include "main.h"
#include "SerialServo.h"
#include "calibracion.h"

#define CENTRO    2048
#define TOL_OK    8           /* pasos (~0.7 grados) */
#define NO_LEIDO  (-99999)

/* Registro de correccion (0x1F): magnitud en bits 0..10, signo en el bit 11. */
static int dec11(int v) { return (v & 0x800) ? -(v & 0x7FF) : (v & 0x7FF); }
static int enc11(int v) { return v < 0 ? (0x800 | ((-v) & 0x7FF)) : (v & 0x7FF); }

static int leer_offset(int id) {
    int v = ReadRegister(id, EEPROM_POSITION_CORRECTION, 2);
    return v < 0 ? NO_LEIDO : dec11(v);
}
static void escribir_offset(int id, int o) {
    if (o > 2047) o = 2047;
    if (o < -2047) o = -2047;
    POSITION_CORRECTION(id, enc11(o));
    HAL_Delay(50);
}
static bool cerca(int p) { return p >= 0 && abs(p - CENTRO) <= TOL_OK; }

bool calibracion_servo(uint8_t id, cal_res_t *r) {
    memset(r, 0, sizeof *r);
    strcpy(r->method, "-");
    int p0 = CurrentLocation(id), o0 = leer_offset(id);
    r->before = p0;
    r->off_before = r->off_after = (o0 == NO_LEIDO) ? 0 : o0;
    r->after = p0;
    if (p0 < 0 || o0 == NO_LEIDO) return false;           /* no responde: no se toca nada */

    Torque_enable(id, 0);
    Write_LockFlag(id, 0);
    Torque_enable(id, 128);                                /* metodo 1 */
    HAL_Delay(100);
    Write_LockFlag(id, 1);
    HAL_Delay(20);
    Torque_enable(id, 0);                                  /* sigue libre para moverlo a mano */
    int p1 = CurrentLocation(id);
    strcpy(r->method, "128");

    if (!cerca(p1) && p1 >= 0) {                           /* metodo 2: offset, probando ambos signos */
        int o1 = leer_offset(id), d = p1 - CENTRO;
        if (o1 != NO_LEIDO) {
            const int cand[2] = { o1 + d, o1 - d };
            strcpy(r->method, "OFF");
            for (int k = 0; k < 2 && !cerca(p1); k++) {
                escribir_offset(id, cand[k]);
                p1 = CurrentLocation(id);
            }
            if (!cerca(p1)) {                              /* ninguno funciono: dejar todo como estaba */
                escribir_offset(id, o0);
                p1 = CurrentLocation(id);
                strcpy(r->method, "-");
            }
        }
    }
    int o2 = leer_offset(id);
    r->after = p1;
    r->off_after = (o2 == NO_LEIDO) ? r->off_before : o2;
    r->ok = cerca(p1);
    return r->ok;
}

bool calibracion_info(uint8_t id, int *offset, int *lmin, int *lmax) {
    int o = leer_offset(id), a = ReadRegister(id, EEPROM_ANGLE_LIMIT_MIN, 2), b = ReadRegister(id, EEPROM_ANGLE_LIMIT_MAX, 2);
    if (o == NO_LEIDO || a < 0 || b < 0) return false;
    *offset = o; *lmin = a; *lmax = b;
    return true;
}

bool calibracion_unlimit(uint8_t id) {
    Min_Max_Angle(id, 0, 4095);
    HAL_Delay(30);
    int o, a, b;
    return calibracion_info(id, &o, &a, &b) && a == 0 && b == 4095;
}
