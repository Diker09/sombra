/*
 * hmi_port.h — lo que hmi_link necesita del hardware.
 * En el STM32 lo implementa hmi_port_stm32.c (usa tu libreria SerialServo y la HAL).
 * En la PC lo implementa firmware_stm32/test/host_sim.c (solo para pruebas).
 */
#ifndef HMI_PORT_H_
#define HMI_PORT_H_
#include <stdbool.h>
#include <stdint.h>

typedef struct {
    int pos;        /* pasos 0..4095 */
    int speed;      /* pasos/s (con signo) */
    int load;       /* crudo, con signo */
    int volt_dV;    /* decimas de voltio */
    int temp_C;     /* grados C */
    int current_mA; /* mA (con signo) */
} servo_fb_t;

/* Resultado de calibrar el cero de un servo (calibracion.c) */
typedef struct {
    int  before, after;          /* pasos antes / despues (-1 = el servo no respondio) */
    int  off_before, off_after;  /* registro de correccion de posicion (0x1F) antes / despues */
    char method[6];              /* "128" (comando de Feetech), "OFF" (escritura del offset) o "-" */
    bool ok;                     /* quedo en 2048 +- 8 pasos */
} cal_res_t;

uint32_t port_ms(void);
void     port_pc_write(const char *s, int n);
bool     port_servo_read(uint8_t id, servo_fb_t *fb);
void     port_servo_goal(const uint8_t *ids, const uint16_t *ticks, int n); /* sync write, SERVO_SPEED */
void     port_servo_torque(uint8_t id, bool on);
bool     port_servo_calibrate(uint8_t id, cal_res_t *r);                   /* fija la pose actual como 2048 pasos */
bool     port_servo_unlimit(uint8_t id);                                   /* limites de angulo del servo = 0..4095 */
bool     port_servo_info(uint8_t id, int *offset, int *lmin, int *lmax);   /* offset 0x1F y limites de angulo 0x09/0x0B */

void     hmi_port_start_rx(void); /* solo STM32: activa la interrupcion de recepcion de USART2 */
#endif
