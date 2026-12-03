/*
 * hc12.c
 */

#include "hc12.h"
#include <stdio.h>
#include <string.h>

static void pon_baud(UART_HandleTypeDef *hu, uint32_t baud)
{
	HAL_UART_Abort(hu);
	hu->Init.BaudRate = baud;
	HAL_UART_Init(hu);            // ya inicializada: solo reconfigura la velocidad
}

static void vacia_rx(UART_HandleTypeDef *hu)
{
	__HAL_UART_CLEAR_OREFLAG(hu);
	while (__HAL_UART_GET_FLAG(hu, UART_FLAG_RXNE))
		(void)hu->Instance->DR;
}

// Envia un comando AT y guarda la respuesta (hasta '\n' o timeout). Devuelve los bytes leidos
static uint16_t at(UART_HandleTypeDef *hu, const char *cmd, char *resp, uint16_t n, uint32_t timeout_ms)
{
	uint16_t k = 0;
	uint32_t t0;

	vacia_rx(hu);
	HAL_UART_Transmit(hu, (uint8_t *)cmd, (uint16_t)strlen(cmd), 50);

	t0 = HAL_GetTick();
	while (k < n - 1 && (HAL_GetTick() - t0) < timeout_ms)
	{
		uint8_t c;
		if (HAL_UART_Receive(hu, &c, 1, 5) == HAL_OK)
		{
			if (c == '\n') break;
			if (c != '\r') resp[k++] = (char)c;
		}
	}
	resp[k] = 0;
	return k;
}

uint32_t HC12_Configura(UART_HandleTypeDef *hu, GPIO_TypeDef *set_port, uint16_t set_pin,
                        uint32_t baud_final, uint8_t canal, char *info, uint16_t ninfo)
{
	static const uint32_t bauds[] = {115200, 9600, 19200, 38400, 57600, 4800, 2400, 1200};
	char r[32], cmd[20], rc[20] = "", rb[20] = "";
	uint32_t encontrado = 0;

	HAL_GPIO_WritePin(set_port, set_pin, GPIO_PIN_RESET);   // modo AT
	HAL_Delay(80);

	for (uint8_t i = 0; i < sizeof bauds / sizeof bauds[0]; i++)
	{
		pon_baud(hu, bauds[i]);
		HAL_Delay(5);
		at(hu, "AT", r, sizeof r, 120);
		if (strstr(r, "OK")) { encontrado = bauds[i]; break; }
	}

	if (encontrado)
	{
		at(hu, "AT+FU3", r, sizeof r, 150);
		snprintf(cmd, sizeof cmd, "AT+C%03u", canal);
		at(hu, cmd, rc, sizeof rc, 150);
		snprintf(cmd, sizeof cmd, "AT+B%lu", (unsigned long)baud_final);
		at(hu, cmd, rb, sizeof rb, 150);
	}

	HAL_GPIO_WritePin(set_port, set_pin, GPIO_PIN_SET);     // modo transparente
	HAL_Delay(120);
	pon_baud(hu, baud_final);

	if (encontrado)
		snprintf(info, ninfo, "HC-12 OK (respondio a %lu): %s %s", (unsigned long)encontrado, rc, rb);
	else
		snprintf(info, ninfo, "HC-12 NO responde: revisa VCC/GND, TX-RX cruzados y SET en PA15");

	return encontrado;
}

void HC12_Envia(UART_HandleTypeDef *hu, const char *buf, uint16_t n)
{
	HAL_UART_Transmit(hu, (uint8_t *)buf, n, 20);
}
