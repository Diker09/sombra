/*
 * hmi_link.h — enlace PC (HMI) <-> STM32 esclavo y arbitraje de mando. Ver PROTOCOLO.md.
 * Modos excluyentes:
 *   IDLE    nadie manda; posicion retenida con torque.
 *   MANUAL  manda la HMI (simulacion -> robot), solo si esta habilitada (ARM,1).
 *   TELEOP  manda el maestro (HC-12); la HMI solo monitorea.
 *   STOP    parada segura: posicion retenida; solo sale con un MODE explicito (rearme).
 */
#ifndef HMI_LINK_H_
#define HMI_LINK_H_
#include <stdint.h>
#include "brazo_config.h"

void hmi_link_init(void);
void hmi_link_rx_byte(uint8_t c);   /* llamar desde la interrupcion de recepcion del PC */
void hmi_link_poll(void);           /* llamar en el while(1) */

/* Para el futuro codigo del HC-12: objetivos del maestro en decimas de grado de motor.
 * Solo se aplican en TELEOP. */
void hmi_link_master_targets(const int16_t ddeg[N_JOINTS]);
#endif
