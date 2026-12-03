/* SOLO PRUEBAS EN PC: compila hmi_link.c + brazo_config.c con un bus de servos SIMULADO.
 * stdin/stdout = enlace con la PC. Se identifica como "*-hostsim" y el backend lo marca EMULADO.
 * Uso: ./host_sim [id_ausente] [id_que_se_calienta] [id_fuera_de_rango] [id_movido_a_mano]
 * id_movido_a_mano: con su torque apagado (modo CAL) ese servo oscila entre 1500 y 2600 pasos, como si lo movieras a mano.
 * Los valores de voltaje/temperatura/corriente son FICTICIOS: solo sirven para probar la HMI. */
#define _POSIX_C_SOURCE 200809L
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <time.h>
#include <unistd.h>
#include "../Core/Src/librerias/brazo_config.h"
#include "../Core/Src/librerias/hmi_link.h"
#include "../Core/Src/librerias/hmi_port.h"

static struct { int pos, goal, torque, present, temp; } F[N_JOINTS];
static int hot_id = -1, hand_id = -1;
static int OFFS[N_JOINTS];                  /* offset 0x1F simulado */

uint32_t port_ms(void) {
    struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
    return (uint32_t)((uint64_t)t.tv_sec * 1000u + (uint64_t)t.tv_nsec / 1000000u);
}
void port_pc_write(const char *s, int n) { if (write(1, s, (size_t)n) < 0) exit(1); }
static int idx(uint8_t id) { for (int i = 0; i < N_JOINTS; i++) if (JOINTS[i].id == id) return F[i].present ? i : -1; return -1; }
bool port_servo_read(uint8_t id, servo_fb_t *fb) {
    int i = idx(id); if (i < 0) return false;
    int moving = F[i].pos != F[i].goal;
    fb->pos = F[i].pos; fb->speed = moving ? (F[i].goal > F[i].pos ? SERVO_SPEED : -SERVO_SPEED) : 0;
    fb->load = moving ? 120 : 15; fb->volt_dV = 121 - i; fb->temp_C = F[i].temp; fb->current_mA = moving ? 260 : 45;
    return true;
}
void port_servo_goal(const uint8_t *ids, const uint16_t *t, int n) { for (int k = 0; k < n; k++) { int i = idx(ids[k]); if (i >= 0) F[i].goal = t[k]; } }
void port_servo_torque(uint8_t id, bool on) { int i = idx(id); if (i >= 0) F[i].torque = on; }

bool port_servo_calibrate(uint8_t id, cal_res_t *r) {
    int i = idx(id); memset(r, 0, sizeof *r); strcpy(r->method, "-");
    if (i < 0) { r->before = r->after = -1; return false; }
    r->before = F[i].pos; r->off_before = OFFS[i];
    OFFS[i] += F[i].pos - 2048;                 /* lectura = crudo - offset: la pose actual pasa a leer 2048 */
    F[i].pos = F[i].goal = 2048; hand_id = hand_id == id ? -1 : hand_id;
    strcpy(r->method, "128"); r->after = 2048; r->off_after = OFFS[i]; r->ok = true;
    return true;
}
bool port_servo_unlimit(uint8_t id) { return idx(id) >= 0; }
bool port_servo_info(uint8_t id, int *offset, int *lmin, int *lmax) {
    int i = idx(id); if (i < 0) return false;
    *offset = OFFS[i]; *lmin = 0; *lmax = 4095; return true;
}

int main(int argc, char **argv) {
    int absent = argc > 1 ? atoi(argv[1]) : -1;
    hot_id = argc > 2 ? atoi(argv[2]) : -1;
    int oor_id = argc > 3 ? atoi(argv[3]) : -1;
    hand_id = argc > 4 ? atoi(argv[4]) : -1;          /* simula un cero mal calibrado */
    for (int i = 0; i < N_JOINTS; i++) {
        F[i].pos = F[i].goal = 2048 + (i == 2 ? 512 : 0);   /* elbow_flex a 45 grados */
        if (JOINTS[i].id == oor_id) F[i].pos = F[i].goal = 2048 - 1600;   /* -140.6 grados: imposible */
        F[i].present = JOINTS[i].id != absent; F[i].temp = 31 + i;
    }
    hmi_link_init();
    uint32_t t_phys = port_ms(), t0 = port_ms();
    for (;;) {
        fd_set r; FD_ZERO(&r); FD_SET(0, &r); struct timeval tv = {0, 1000};
        if (select(1, &r, 0, 0, &tv) > 0) {
            unsigned char buf[256]; ssize_t n = read(0, buf, sizeof buf);
            if (n <= 0) return 0;
            for (ssize_t k = 0; k < n; k++) hmi_link_rx_byte(buf[k]);
        }
        hmi_link_poll();
        uint32_t now = port_ms();
        if (now - t_phys >= 10) {           /* "fisica": sigue al objetivo a SERVO_SPEED pasos/s */
            int step = SERVO_SPEED * (int)(now - t_phys) / 1000; t_phys = now;
            for (int i = 0; i < N_JOINTS; i++) if (F[i].torque) {
                int d = F[i].goal - F[i].pos; F[i].pos += d > step ? step : d < -step ? -step : d;
            }
        }
        if (hand_id > 0) {                  /* "mano": oscila un servo sin torque (solo pruebas) */
            int i = idx((uint8_t)hand_id);
            if (i >= 0 && !F[i].torque) {
                int ph = (int)((now - t0) % 2000);
                F[i].pos = F[i].goal = 1500 + (ph < 1000 ? ph : 2000 - ph) * 1100 / 1000;
            }
        }
        if (hot_id > 0 && now - t0 > 1500) { int i = idx((uint8_t)hot_id); if (i >= 0) F[i].temp = 75; }
    }
}
