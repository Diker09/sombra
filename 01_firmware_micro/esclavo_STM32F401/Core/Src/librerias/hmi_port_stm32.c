/*
 * hmi_port_stm32.c — implementacion de hmi_port.h para el STM32F401 (Black Pill).
 *   USART1 (PA9, half-duplex, 1 Mbps): bus de los STS3215 -> tu libreria SerialServo.
 *   USART2 (PA2 TX / PA3 RX, 115200): enlace con la PC (adaptador USB-UART).
 * La recepcion de USART2 es por interrupcion (RXNE) hacia el buffer de hmi_link.
 * NOTA: si algun dia activas "USART2 global interrupt" en CubeMX, CubeMX generara otro
 * USART2_IRQHandler en stm32f4xx_it.c: borra este o aquel para no duplicar el simbolo.
 */
#include "main.h"
#include "SerialServo.h"
#include "brazo_config.h"
#include "hmi_link.h"
#include "hmi_port.h"
#include "calibracion.h"

extern UART_HandleTypeDef huart2;

uint32_t port_ms(void) { return HAL_GetTick(); }

void port_pc_write(const char *s, int n) { HAL_UART_Transmit(&huart2, (uint8_t *)s, (uint16_t)n, 50); }

bool port_servo_read(uint8_t id, servo_fb_t *fb) {
    Servo_Feedback f;
    if (!ReadFeedback(id, &f)) return false;
    fb->pos = f.Position;   fb->speed = f.Speed;     fb->load = f.Load;
    fb->volt_dV = f.Voltage; fb->temp_C = f.Temperature; fb->current_mA = f.Current;
    return true;
}

void port_servo_goal(const uint8_t *ids, const uint16_t *ticks, int n) {
    uint8_t id[N_JOINTS]; int pos[N_JOINTS], time[N_JOINTS], speed[N_JOINTS];
    if (n < 1 || n > N_JOINTS) return;
    for (int i = 0; i < n; i++) { id[i] = ids[i]; pos[i] = ticks[i]; time[i] = 0; speed[i] = SERVO_SPEED; }
    SyncWrite_Packet w = { (uint8_t)n, id, pos, time, speed };
    Sync_write(w);
}

void port_servo_torque(uint8_t id, bool on) { Torque_enable(id, on ? 1 : 0); }

bool port_servo_calibrate(uint8_t id, cal_res_t *r) { return calibracion_servo(id, r); }
bool port_servo_unlimit(uint8_t id) { return calibracion_unlimit(id); }
bool port_servo_info(uint8_t id, int *offset, int *lmin, int *lmax) { return calibracion_info(id, offset, lmin, lmax); }

/* Llamar una vez despues de MX_USART2_UART_Init() */
void hmi_port_start_rx(void) {
    __HAL_UART_ENABLE_IT(&huart2, UART_IT_RXNE);
    HAL_NVIC_SetPriority(USART2_IRQn, 5, 0);
    HAL_NVIC_EnableIRQ(USART2_IRQn);
}

void USART2_IRQHandler(void) {
    uint32_t sr = USART2->SR;
    if (sr & (USART_SR_RXNE | USART_SR_ORE | USART_SR_FE | USART_SR_NE)) {
        uint8_t c = (uint8_t)(USART2->DR & 0xFF);   /* leer DR tambien limpia ORE/FE/NE */
        if (sr & USART_SR_RXNE) hmi_link_rx_byte(c);
    }
}
