/* USER CODE BEGIN Header */
/**
  ******************************************************************************
  * @file           : main.c
  * @brief          : Main program body
  ******************************************************************************
  * @attention
  *
  * Copyright (c) 2026 STMicroelectronics.
  * All rights reserved.
  *
  * This software is licensed under terms that can be found in the LICENSE file
  * in the root directory of this software component.
  * If no LICENSE file comes with this software, it is provided AS-IS.
  *
  ******************************************************************************
  */
/* USER CODE END Header */
/* Includes ------------------------------------------------------------------*/
#include "main.h"
#include "usb_device.h"

/* Private includes ----------------------------------------------------------*/
/* USER CODE BEGIN Includes */
#include <stdio.h>
#include <string.h>
#include <stddef.h>
#include "tca9548a.h"
#include "usb_cdc.h"
#include "hc12.h"
/* USER CODE END Includes */

/* Private typedef -----------------------------------------------------------*/
/* USER CODE BEGIN PTD */
// Configuracion que se guarda en flash (ceros e inversion de cada articulacion)
typedef struct {
  uint32_t magic;
  int16_t  cero[5];   // lectura cruda (0..4095) que corresponde a 0 grados del esclavo
  uint8_t  inv;       // bit i = invierte el sentido de la articulacion i+1
  uint8_t  rsv;
  uint32_t chk;
} cfg_t;
/* USER CODE END PTD */

/* Private define ------------------------------------------------------------*/
/* USER CODE BEGIN PD */
/* ======================= AJUSTES DEL MAESTRO ======================= */
#define N_ART        5        // articulaciones con AS5600 (1..5); la 6 (pinza) sale del gatillo FSR
#define AS5600_ADDR7 0x36
#define AS5600_REG   0x0C     // RAW ANGLE
#define SAMPLE_HZ    100      // lectura de sensores y linea de datos por CDC
#define TX_DIV       2        // trama HC-12 cada 2 muestras  -> 50 Hz
#define ECO_DIV      50       // eco de la trama por CDC cada 50 muestras -> 2 Hz
#define SCAN_MS      5000     // reintento de sensores que no responden

// PCB v2: los 5 AS5600 van al TCA9548A (I2C1 PB6/PB7), canales SD2..SD6 / SC2..SC6.
// Un valor -1 usaria I2C3 directo (PA8/PB4); ya no se usa.
static const int8_t CANAL_MUX[N_ART] = { 2, 3, 4, 5, 6 };

// HC-12: debe coincidir con el del esclavo
#define HC12_BAUD    115200
#define HC12_CANAL   1

// Pinza: lectura del FSR (PA0, 0..4095) -> decimas de grado del servo 6
#define FSR_REPOSO        150   // por debajo: pinza abierta
#define FSR_MAX           3000  // por encima: pinza cerrada
#define PINZA_ABIERTA_DD  0
#define PINZA_CERRADA_DD  600

// Flash: ultimo sector del F401CC (128 KB en 0x08020000). El programa debe quedar por debajo
#define CFG_DIR     0x08020000u
#define CFG_SECTOR  FLASH_SECTOR_5
#define CFG_MAGIC   0x534D4231u
/* =================================================================== */
/* USER CODE END PD */

/* Private macro -------------------------------------------------------------*/
/* USER CODE BEGIN PM */

/* USER CODE END PM */

/* Private variables ---------------------------------------------------------*/
ADC_HandleTypeDef hadc1;
DMA_HandleTypeDef hdma_adc1;

I2C_HandleTypeDef hi2c1;

TIM_HandleTypeDef htim3;

UART_HandleTypeDef huart1;
UART_HandleTypeDef huart2;
DMA_HandleTypeDef hdma_usart1_rx;

/* USER CODE BEGIN PV */
TCA9548A_t tca;
I2C_HandleTypeDef hi2c3;            // solo para S1 (se inicializa a mano, sin CubeMX)
uint8_t presente[N_ART];            // 1 = el AS5600 responde
int16_t ultimo[N_ART];              // ultima lectura cruda (-1 = sin dato)
cfg_t   cfg;
char    hc12_info[96];
/* USER CODE END PV */

/* Private function prototypes -----------------------------------------------*/
void SystemClock_Config(void);
static void MX_GPIO_Init(void);
static void MX_DMA_Init(void);
static void MX_ADC1_Init(void);
static void MX_I2C1_Init(void);
static void MX_TIM3_Init(void);
static void MX_USART1_UART_Init(void);
static void MX_USART2_UART_Init(void);
/* USER CODE BEGIN PFP */
static void    I2C3_Init(void);
static uint8_t escanea(void);
static void    diagnostico(void);
static int16_t lee_art(uint8_t i);
static uint16_t lee_fsr(void);
static int     arma_trama(char *b, int nb, uint16_t seq, const int16_t *raw, uint16_t fsr);
static void    cfg_carga(void);
static void    cfg_guarda(void);
static void    muestra_cfg(void);
static void    procesa_comandos(void);
/* USER CODE END PFP */

/* Private user code ---------------------------------------------------------*/
/* USER CODE BEGIN 0 */

/* USER CODE END 0 */

/**
  * @brief  The application entry point.
  * @retval int
  */
int main(void)
{

  /* USER CODE BEGIN 1 */

  /* USER CODE END 1 */

  /* MCU Configuration--------------------------------------------------------*/

  /* Reset of all peripherals, Initializes the Flash interface and the Systick. */
  HAL_Init();

  /* USER CODE BEGIN Init */

  /* USER CODE END Init */

  /* Configure the system clock */
  SystemClock_Config();

  /* USER CODE BEGIN SysInit */

  /* USER CODE END SysInit */

  /* Initialize all configured peripherals */
  MX_GPIO_Init();
  MX_DMA_Init();
  MX_ADC1_Init();
  MX_I2C1_Init();
  MX_TIM3_Init();
  MX_USART1_UART_Init();
  MX_USART2_UART_Init();
  MX_USB_DEVICE_Init();
  /* USER CODE BEGIN 2 */
  // CubeMX deja estos pines en bajo: HC12_SET bajo = modo AT, MUX_RESET bajo = mux en reset
  HAL_GPIO_WritePin(HC12_SET_GPIO_Port, HC12_SET_Pin, GPIO_PIN_SET);

  TCA9548A_Init(&tca, &hi2c1, 0, MUX_RESET_GPIO_Port, MUX_RESET_Pin);
  TCA9548A_Reset(&tca);
  cfg_carga();

  // Deja el HC-12 en FU3, canal HC12_CANAL y HC12_BAUD (USART1: PA9 TX, PA10 RX)
  HC12_Configura(&huart1, HC12_SET_GPIO_Port, HC12_SET_Pin, HC12_BAUD, HC12_CANAL,
                 hc12_info, sizeof hc12_info);

  HAL_Delay(1000);   // tiempo para que el PC abra el puerto USB antes del diagnostico
  diagnostico();
  /* USER CODE END 2 */

  /* Infinite loop */
  /* USER CODE BEGIN WHILE */
  while (1)
  {
    /* USER CODE END WHILE */

    /* USER CODE BEGIN 3 */
    static uint32_t prox = 0, prox_scan = 0, n_muestra = 0;
    static uint16_t seq = 0;
    static char linea[64], trama[80], eco[96];

    procesa_comandos();

    uint32_t ahora = HAL_GetTick();
    if ((int32_t)(ahora - prox) < 0) continue;
    prox = ahora + 1000 / SAMPLE_HZ;

    // Revisa periodicamente que sensores responden (permite conectar uno despues)
    if ((int32_t)(ahora - prox_scan) >= 0)
    {
      prox_scan = ahora + SCAN_MS;
      escanea();
      int n = snprintf(linea, sizeof linea, "# presentes:");
      for (uint8_t i = 0; i < N_ART; i++)
        n += snprintf(linea + n, sizeof linea - n, "%u%c", presente[i], i == N_ART - 1 ? '\n' : ',');
      usb_uart_writen(linea, n);
    }

    // Lectura de los 5 AS5600 y del gatillo
    uint8_t todos = 1;
    for (uint8_t i = 0; i < N_ART; i++)
    {
      ultimo[i] = lee_art(i);
      if (ultimo[i] < 0) todos = 0;
    }
    TCA9548A_ApagaTodos(&tca);
    uint16_t fsr = lee_fsr();

    // Linea de datos por CDC: a1,a2,a3,a4,a5,fsr (formato de herramientas/interfaz_sensores.py)
    int len = 0;
    for (uint8_t i = 0; i < N_ART; i++)
      len += snprintf(linea + len, sizeof linea - len, "%d,", ultimo[i]);
    len += snprintf(linea + len, sizeof linea - len, "%u\n", fsr);
    usb_uart_writen(linea, len);

    // LED (activo en bajo): fijo = 5 sensores OK; parpadea = falta alguno
    n_muestra++;
    if (todos) HAL_GPIO_WritePin(LED_GPIO_Port, LED_Pin, GPIO_PIN_RESET);
    else if (n_muestra % 10 == 0) HAL_GPIO_TogglePin(LED_GPIO_Port, LED_Pin);

    // Trama al esclavo por HC-12
    if (n_muestra % TX_DIV == 0)
    {
      int nt = arma_trama(trama, sizeof trama, seq++, ultimo, fsr);
      HC12_Envia(&huart1, trama, (uint16_t)nt);

      if (n_muestra % ECO_DIV == 0)
      {
        int ne = snprintf(eco, sizeof eco, "# tx %s", trama);
        usb_uart_writen(eco, ne);
      }
    }
  }
  /* USER CODE END 3 */
}

/**
  * @brief System Clock Configuration
  * @retval None
  */
void SystemClock_Config(void)
{
  RCC_OscInitTypeDef RCC_OscInitStruct = {0};
  RCC_ClkInitTypeDef RCC_ClkInitStruct = {0};

  /** Configure the main internal regulator output voltage
  */
  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE2);

  /** Initializes the RCC Oscillators according to the specified parameters
  * in the RCC_OscInitTypeDef structure.
  */
  RCC_OscInitStruct.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  RCC_OscInitStruct.HSEState = RCC_HSE_ON;
  RCC_OscInitStruct.PLL.PLLState = RCC_PLL_ON;
  RCC_OscInitStruct.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  RCC_OscInitStruct.PLL.PLLM = 25;
  RCC_OscInitStruct.PLL.PLLN = 336;
  RCC_OscInitStruct.PLL.PLLP = RCC_PLLP_DIV4;
  RCC_OscInitStruct.PLL.PLLQ = 7;
  if (HAL_RCC_OscConfig(&RCC_OscInitStruct) != HAL_OK)
  {
    Error_Handler();
  }

  /** Initializes the CPU, AHB and APB buses clocks
  */
  RCC_ClkInitStruct.ClockType = RCC_CLOCKTYPE_HCLK|RCC_CLOCKTYPE_SYSCLK
                              |RCC_CLOCKTYPE_PCLK1|RCC_CLOCKTYPE_PCLK2;
  RCC_ClkInitStruct.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  RCC_ClkInitStruct.AHBCLKDivider = RCC_SYSCLK_DIV1;
  RCC_ClkInitStruct.APB1CLKDivider = RCC_HCLK_DIV2;
  RCC_ClkInitStruct.APB2CLKDivider = RCC_HCLK_DIV1;

  if (HAL_RCC_ClockConfig(&RCC_ClkInitStruct, FLASH_LATENCY_2) != HAL_OK)
  {
    Error_Handler();
  }
}

/**
  * @brief ADC1 Initialization Function
  * @param None
  * @retval None
  */
static void MX_ADC1_Init(void)
{

  /* USER CODE BEGIN ADC1_Init 0 */

  /* USER CODE END ADC1_Init 0 */

  ADC_ChannelConfTypeDef sConfig = {0};

  /* USER CODE BEGIN ADC1_Init 1 */

  /* USER CODE END ADC1_Init 1 */

  /** Configure the global features of the ADC (Clock, Resolution, Data Alignment and number of conversion)
  */
  hadc1.Instance = ADC1;
  hadc1.Init.ClockPrescaler = ADC_CLOCK_SYNC_PCLK_DIV4;
  hadc1.Init.Resolution = ADC_RESOLUTION_12B;
  hadc1.Init.ScanConvMode = DISABLE;
  hadc1.Init.ContinuousConvMode = ENABLE;
  hadc1.Init.DiscontinuousConvMode = DISABLE;
  hadc1.Init.ExternalTrigConvEdge = ADC_EXTERNALTRIGCONVEDGE_NONE;
  hadc1.Init.ExternalTrigConv = ADC_SOFTWARE_START;
  hadc1.Init.DataAlign = ADC_DATAALIGN_RIGHT;
  hadc1.Init.NbrOfConversion = 1;
  hadc1.Init.DMAContinuousRequests = ENABLE;
  hadc1.Init.EOCSelection = ADC_EOC_SEQ_CONV;
  if (HAL_ADC_Init(&hadc1) != HAL_OK)
  {
    Error_Handler();
  }

  /** Configure for the selected ADC regular channel its corresponding rank in the sequencer and its sample time.
  */
  sConfig.Channel = ADC_CHANNEL_0;
  sConfig.Rank = 1;
  sConfig.SamplingTime = ADC_SAMPLETIME_144CYCLES;
  if (HAL_ADC_ConfigChannel(&hadc1, &sConfig) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN ADC1_Init 2 */

  /* USER CODE END ADC1_Init 2 */

}

/**
  * @brief I2C1 Initialization Function
  * @param None
  * @retval None
  */
static void MX_I2C1_Init(void)
{

  /* USER CODE BEGIN I2C1_Init 0 */

  /* USER CODE END I2C1_Init 0 */

  /* USER CODE BEGIN I2C1_Init 1 */

  /* USER CODE END I2C1_Init 1 */
  hi2c1.Instance = I2C1;
  hi2c1.Init.ClockSpeed = 400000;
  hi2c1.Init.DutyCycle = I2C_DUTYCYCLE_2;
  hi2c1.Init.OwnAddress1 = 0;
  hi2c1.Init.AddressingMode = I2C_ADDRESSINGMODE_7BIT;
  hi2c1.Init.DualAddressMode = I2C_DUALADDRESS_DISABLE;
  hi2c1.Init.OwnAddress2 = 0;
  hi2c1.Init.GeneralCallMode = I2C_GENERALCALL_DISABLE;
  hi2c1.Init.NoStretchMode = I2C_NOSTRETCH_DISABLE;
  if (HAL_I2C_Init(&hi2c1) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN I2C1_Init 2 */

  /* USER CODE END I2C1_Init 2 */

}

/**
  * @brief TIM3 Initialization Function
  * @param None
  * @retval None
  */
static void MX_TIM3_Init(void)
{

  /* USER CODE BEGIN TIM3_Init 0 */

  /* USER CODE END TIM3_Init 0 */

  TIM_ClockConfigTypeDef sClockSourceConfig = {0};
  TIM_MasterConfigTypeDef sMasterConfig = {0};

  /* USER CODE BEGIN TIM3_Init 1 */

  /* USER CODE END TIM3_Init 1 */
  htim3.Instance = TIM3;
  htim3.Init.Prescaler = 8399;
  htim3.Init.CounterMode = TIM_COUNTERMODE_UP;
  htim3.Init.Period = 199;
  htim3.Init.ClockDivision = TIM_CLOCKDIVISION_DIV1;
  htim3.Init.AutoReloadPreload = TIM_AUTORELOAD_PRELOAD_DISABLE;
  if (HAL_TIM_Base_Init(&htim3) != HAL_OK)
  {
    Error_Handler();
  }
  sClockSourceConfig.ClockSource = TIM_CLOCKSOURCE_INTERNAL;
  if (HAL_TIM_ConfigClockSource(&htim3, &sClockSourceConfig) != HAL_OK)
  {
    Error_Handler();
  }
  sMasterConfig.MasterOutputTrigger = TIM_TRGO_RESET;
  sMasterConfig.MasterSlaveMode = TIM_MASTERSLAVEMODE_DISABLE;
  if (HAL_TIMEx_MasterConfigSynchronization(&htim3, &sMasterConfig) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN TIM3_Init 2 */

  /* USER CODE END TIM3_Init 2 */

}

/**
  * @brief USART1 Initialization Function
  * @param None
  * @retval None
  */
static void MX_USART1_UART_Init(void)
{

  /* USER CODE BEGIN USART1_Init 0 */

  /* USER CODE END USART1_Init 0 */

  /* USER CODE BEGIN USART1_Init 1 */

  /* USER CODE END USART1_Init 1 */
  huart1.Instance = USART1;
  huart1.Init.BaudRate = 115200;
  huart1.Init.WordLength = UART_WORDLENGTH_8B;
  huart1.Init.StopBits = UART_STOPBITS_1;
  huart1.Init.Parity = UART_PARITY_NONE;
  huart1.Init.Mode = UART_MODE_TX_RX;
  huart1.Init.HwFlowCtl = UART_HWCONTROL_NONE;
  huart1.Init.OverSampling = UART_OVERSAMPLING_16;
  if (HAL_UART_Init(&huart1) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN USART1_Init 2 */

  /* USER CODE END USART1_Init 2 */

}

/**
  * @brief USART2 Initialization Function
  * @param None
  * @retval None
  */
static void MX_USART2_UART_Init(void)
{

  /* USER CODE BEGIN USART2_Init 0 */

  /* USER CODE END USART2_Init 0 */

  /* USER CODE BEGIN USART2_Init 1 */

  /* USER CODE END USART2_Init 1 */
  huart2.Instance = USART2;
  huart2.Init.BaudRate = 9600;
  huart2.Init.WordLength = UART_WORDLENGTH_8B;
  huart2.Init.StopBits = UART_STOPBITS_1;
  huart2.Init.Parity = UART_PARITY_NONE;
  huart2.Init.Mode = UART_MODE_TX_RX;
  huart2.Init.HwFlowCtl = UART_HWCONTROL_NONE;
  huart2.Init.OverSampling = UART_OVERSAMPLING_16;
  if (HAL_UART_Init(&huart2) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN USART2_Init 2 */

  /* USER CODE END USART2_Init 2 */

}

/**
  * Enable DMA controller clock
  */
static void MX_DMA_Init(void)
{

  /* DMA controller clock enable */
  __HAL_RCC_DMA2_CLK_ENABLE();

  /* DMA interrupt init */
  /* DMA2_Stream0_IRQn interrupt configuration */
  HAL_NVIC_SetPriority(DMA2_Stream0_IRQn, 1, 0);
  HAL_NVIC_EnableIRQ(DMA2_Stream0_IRQn);
  /* DMA2_Stream2_IRQn interrupt configuration */
  HAL_NVIC_SetPriority(DMA2_Stream2_IRQn, 1, 0);
  HAL_NVIC_EnableIRQ(DMA2_Stream2_IRQn);

}

/**
  * @brief GPIO Initialization Function
  * @param None
  * @retval None
  */
static void MX_GPIO_Init(void)
{
  GPIO_InitTypeDef GPIO_InitStruct = {0};
  /* USER CODE BEGIN MX_GPIO_Init_1 */

  /* USER CODE END MX_GPIO_Init_1 */

  /* GPIO Ports Clock Enable */
  __HAL_RCC_GPIOC_CLK_ENABLE();
  __HAL_RCC_GPIOH_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();

  /*Configure GPIO pin Output Level */
  HAL_GPIO_WritePin(LED_GPIO_Port, LED_Pin, GPIO_PIN_RESET);

  /*Configure GPIO pin Output Level */
  HAL_GPIO_WritePin(HC12_SET_GPIO_Port, HC12_SET_Pin, GPIO_PIN_SET);

  /*Configure GPIO pin Output Level */
  HAL_GPIO_WritePin(MUX_RESET_GPIO_Port, MUX_RESET_Pin, GPIO_PIN_RESET);

  /*Configure GPIO pin : LED_Pin */
  GPIO_InitStruct.Pin = LED_Pin;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(LED_GPIO_Port, &GPIO_InitStruct);

  /*Configure GPIO pin : HC12_SET_Pin */
  GPIO_InitStruct.Pin = HC12_SET_Pin;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(HC12_SET_GPIO_Port, &GPIO_InitStruct);

  /*Configure GPIO pin : MUX_RESET_Pin */
  GPIO_InitStruct.Pin = MUX_RESET_Pin;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(MUX_RESET_GPIO_Port, &GPIO_InitStruct);

  /*Configure GPIO pins : DFP_BUSY_Pin BTN_ENGANCHE_Pin */
  GPIO_InitStruct.Pin = DFP_BUSY_Pin|BTN_ENGANCHE_Pin;
  GPIO_InitStruct.Mode = GPIO_MODE_INPUT;
  GPIO_InitStruct.Pull = GPIO_PULLUP;
  HAL_GPIO_Init(GPIOB, &GPIO_InitStruct);

  /* USER CODE BEGIN MX_GPIO_Init_2 */

  /* USER CODE END MX_GPIO_Init_2 */
}

/* USER CODE BEGIN 4 */

/* ---------------------------- Sensores ---------------------------- */

// I2C3 para S1: PA8 = SCL (AF4), PB4 = SDA (AF9). Pull-ups internas por si el modulo no trae
static void I2C3_Init(void)
{
  GPIO_InitTypeDef g = {0};

  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  g.Mode  = GPIO_MODE_AF_OD;
  g.Pull  = GPIO_PULLUP;
  g.Speed = GPIO_SPEED_FREQ_VERY_HIGH;
  g.Pin = GPIO_PIN_8; g.Alternate = GPIO_AF4_I2C3; HAL_GPIO_Init(GPIOA, &g);
  g.Pin = GPIO_PIN_4; g.Alternate = GPIO_AF9_I2C3; HAL_GPIO_Init(GPIOB, &g);

  __HAL_RCC_I2C3_CLK_ENABLE();
  __HAL_RCC_I2C3_FORCE_RESET();
  __HAL_RCC_I2C3_RELEASE_RESET();

  hi2c3.Instance             = I2C3;
  hi2c3.Init.ClockSpeed      = 100000;
  hi2c3.Init.DutyCycle       = I2C_DUTYCYCLE_2;
  hi2c3.Init.OwnAddress1     = 0;
  hi2c3.Init.AddressingMode  = I2C_ADDRESSINGMODE_7BIT;
  hi2c3.Init.DualAddressMode = I2C_DUALADDRESS_DISABLE;
  hi2c3.Init.OwnAddress2     = 0;
  hi2c3.Init.GeneralCallMode = I2C_GENERALCALL_DISABLE;
  hi2c3.Init.NoStretchMode   = I2C_NOSTRETCH_DISABLE;
  hi2c3.State = HAL_I2C_STATE_RESET;
  HAL_I2C_Init(&hi2c3);
}

static HAL_StatusTypeDef lee_as5600(I2C_HandleTypeDef *h, uint16_t *raw)
{
  uint8_t b[2];
  HAL_StatusTypeDef st = HAL_I2C_Mem_Read(h, AS5600_ADDR7 << 1, AS5600_REG, I2C_MEMADD_SIZE_8BIT, b, 2, 5);
  if (st == HAL_OK) *raw = (uint16_t)(((b[0] << 8) | b[1]) & 0x0FFF);
  return st;
}

// Lectura cruda 0..4095 de la articulacion i (0..4), o -1 si no responde
static int16_t lee_art(uint8_t i)
{
  uint16_t raw;
  HAL_StatusTypeDef st;

  if (!presente[i]) return -1;

  if (CANAL_MUX[i] < 0)
    st = lee_as5600(&hi2c3, &raw);
  else
  {
    st = TCA9548A_SelectCanal(&tca, (uint8_t)CANAL_MUX[i]);
    if (st == HAL_OK) st = lee_as5600(&hi2c1, &raw);
  }

  if (st != HAL_OK) { presente[i] = 0; return -1; }   // se reintenta en el proximo escaneo
  return (int16_t)raw;
}

static uint16_t lee_fsr(void)
{
  uint16_t v = 0;
  HAL_ADC_Start(&hadc1);
  if (HAL_ADC_PollForConversion(&hadc1, 2) == HAL_OK) v = (uint16_t)HAL_ADC_GetValue(&hadc1);
  HAL_ADC_Stop(&hadc1);
  return v;
}

// Marca en presente[] los sensores que responden y devuelve cuantos hay
static uint8_t escanea(void)
{
  uint8_t n = 0;
  uint8_t mux_ok = (TCA9548A_Presente(&tca) == HAL_OK) || (TCA9548A_Recupera(&tca) == HAL_OK);

  for (uint8_t i = 0; i < N_ART; i++)
  {
    if (CANAL_MUX[i] < 0)
    {
      if (HAL_I2C_IsDeviceReady(&hi2c3, AS5600_ADDR7 << 1, 2, 5) != HAL_OK)
      {
        HAL_I2C_DeInit(&hi2c3);   // recupera el bus por si quedo colgado
        I2C3_Init();
        presente[i] = (HAL_I2C_IsDeviceReady(&hi2c3, AS5600_ADDR7 << 1, 2, 5) == HAL_OK);
      }
      else presente[i] = 1;
    }
    else
      presente[i] = mux_ok ? TCA9548A_CanalTieneDispositivo(&tca, (uint8_t)CANAL_MUX[i], AS5600_ADDR7) : 0;
    n += presente[i];
  }
  return n;
}

static void diagnostico(void)
{
  static char b[112];

  usb_uart_write("# ===== MAESTRO SOMBRA =====\n");
  snprintf(b, sizeof b, "# %s\n", hc12_info);
  usb_uart_write(b);

  if (TCA9548A_Presente(&tca) != HAL_OK)
    usb_uart_write("# mux sin respuesta en 0x70: revisa 3V3, GND, SDA/SCL (PB7/PB6), A0-A2 a GND y RESET (PB5)\n");

  escanea();
  for (uint8_t i = 0; i < N_ART; i++)
  {
    if (CANAL_MUX[i] < 0)
      snprintf(b, sizeof b, "# S%u (I2C3 PA8/PB4): %s\n", i + 1,
               presente[i] ? "OK" : "NO responde (revisa SDA=PB4, SCL=PA8, 3V3, GND)");
    else
      snprintf(b, sizeof b, "# S%u (mux SD%u/SC%u): %s\n", i + 1, CANAL_MUX[i], CANAL_MUX[i],
               presente[i] ? "OK" : "NO responde (revisa SDn/SCn, 3V3, GND)");
    usb_uart_write(b);
  }
  muestra_cfg();
  usb_uart_write("# comandos: Z = cero en la pose actual | I1..I5 = invertir | ? = estado | H = reconfigurar HC-12 | R = borrar ceros\n");
}

/* ----------------------------- Trama ----------------------------- */

// Grados del esclavo en decimas: (crudo - cero) envuelto a +-180 grados
static int32_t art_dd(uint8_t i, int16_t raw)
{
  int32_t d = (int32_t)raw - cfg.cero[i];
  if (d >  2048) d -= 4096;
  if (d < -2048) d += 4096;
  d = d * 3600 / 4096;
  return (cfg.inv & (1u << i)) ? -d : d;
}

static int32_t pinza_dd(uint16_t fsr)
{
  if (fsr <= FSR_REPOSO) return PINZA_ABIERTA_DD;
  if (fsr >= FSR_MAX)    return PINZA_CERRADA_DD;
  return PINZA_ABIERTA_DD + (int32_t)(fsr - FSR_REPOSO) * (PINZA_CERRADA_DD - PINZA_ABIERTA_DD)
                            / (FSR_MAX - FSR_REPOSO);
}

// $M,seq,d1,d2,d3,d4,d5,d6*HH\n   (decimas de grado; '-' = sin dato; HH = XOR entre '$' y '*')
static int arma_trama(char *b, int nb, uint16_t seq, const int16_t *raw, uint16_t fsr)
{
  int n = snprintf(b, nb, "$M,%u", seq);
  for (uint8_t i = 0; i < N_ART; i++)
  {
    if (raw[i] < 0) n += snprintf(b + n, nb - n, ",-");
    else            n += snprintf(b + n, nb - n, ",%ld", (long)art_dd(i, raw[i]));
  }
  n += snprintf(b + n, nb - n, ",%ld", (long)pinza_dd(fsr));

  uint8_t x = 0;
  for (int k = 1; k < n; k++) x ^= (uint8_t)b[k];
  n += snprintf(b + n, nb - n, "*%02X\n", x);
  return n;
}

/* ------------------------- Configuracion ------------------------- */

static uint32_t cfg_chk(const cfg_t *c)
{
  const uint8_t *p = (const uint8_t *)c;
  uint32_t h = 2166136261u;                       // FNV-1a
  for (uint32_t k = 0; k < offsetof(cfg_t, chk); k++) { h ^= p[k]; h *= 16777619u; }
  return h;
}

static void cfg_carga(void)
{
  memcpy(&cfg, (const void *)CFG_DIR, sizeof cfg);
  if (cfg.magic != CFG_MAGIC || cfg.chk != cfg_chk(&cfg))
  {
    memset(&cfg, 0, sizeof cfg);
    for (uint8_t i = 0; i < N_ART; i++) cfg.cero[i] = 2048;
  }
}

// Borra el sector 5 y escribe la configuracion (el micro se detiene ~1 s mientras borra)
static void cfg_guarda(void)
{
  FLASH_EraseInitTypeDef e = {0};
  uint32_t err = 0;
  const uint32_t *w = (const uint32_t *)&cfg;

  cfg.magic = CFG_MAGIC;
  cfg.chk   = cfg_chk(&cfg);

  HAL_FLASH_Unlock();
  __HAL_FLASH_CLEAR_FLAG(FLASH_FLAG_EOP | FLASH_FLAG_OPERR | FLASH_FLAG_WRPERR |
                         FLASH_FLAG_PGAERR | FLASH_FLAG_PGPERR | FLASH_FLAG_PGSERR);
  e.TypeErase    = FLASH_TYPEERASE_SECTORS;
  e.Sector       = CFG_SECTOR;
  e.NbSectors    = 1;
  e.VoltageRange = FLASH_VOLTAGE_RANGE_3;
  if (HAL_FLASHEx_Erase(&e, &err) == HAL_OK)
    for (uint32_t k = 0; k < sizeof cfg / 4; k++)
      HAL_FLASH_Program(FLASH_TYPEPROGRAM_WORD, CFG_DIR + 4 * k, w[k]);
  HAL_FLASH_Lock();
}

static void muestra_cfg(void)
{
  static char b[112];
  int n = snprintf(b, sizeof b, "# ceros:");
  for (uint8_t i = 0; i < N_ART; i++) n += snprintf(b + n, sizeof b - n, " %d", cfg.cero[i]);
  n += snprintf(b + n, sizeof b - n, " | invertidas:");
  for (uint8_t i = 0; i < N_ART; i++)
    if (cfg.inv & (1u << i)) n += snprintf(b + n, sizeof b - n, " %u", i + 1);
  snprintf(b + n, sizeof b - n, "\n");
  usb_uart_write(b);
}

// Comandos de una linea por el CDC
static void procesa_comandos(void)
{
  static char cmd[16];
  static uint8_t k = 0;
  static char b[112];
  int c;

  while ((c = usb_uart_getc()) >= 0)
  {
    if (c != '\r' && c != '\n')
    {
      if (k < sizeof cmd - 1) cmd[k++] = (char)c;
      continue;
    }
    if (k == 0) continue;
    cmd[k] = 0;
    k = 0;

    char op = cmd[0];
    if (op >= 'a' && op <= 'z') op -= 32;

    if (op == 'Z')
    {
      uint8_t faltan = 0;
      for (uint8_t i = 0; i < N_ART; i++)
      {
        if (ultimo[i] >= 0) cfg.cero[i] = ultimo[i];
        else faltan++;
      }
      cfg_guarda();
      usb_uart_write(faltan ? "# cero guardado (los sensores sin lectura conservan su cero anterior)\n"
                            : "# cero guardado: la pose actual = 0 grados en las 5 articulaciones\n");
      muestra_cfg();
    }
    else if (op == 'I' && cmd[1] >= '1' && cmd[1] <= '5')
    {
      cfg.inv ^= (uint8_t)(1u << (cmd[1] - '1'));
      cfg_guarda();
      snprintf(b, sizeof b, "# articulacion %c %s\n", cmd[1],
               (cfg.inv & (1u << (cmd[1] - '1'))) ? "invertida" : "normal");
      usb_uart_write(b);
    }
    else if (op == 'R')
    {
      for (uint8_t i = 0; i < N_ART; i++) cfg.cero[i] = 2048;
      cfg.inv = 0;
      cfg_guarda();
      usb_uart_write("# configuracion borrada (ceros = 2048, sin inversion)\n");
    }
    else if (op == 'H')
    {
      HC12_Configura(&huart1, HC12_SET_GPIO_Port, HC12_SET_Pin, HC12_BAUD, HC12_CANAL,
                     hc12_info, sizeof hc12_info);
      snprintf(b, sizeof b, "# %s\n", hc12_info);
      usb_uart_write(b);
    }
    else if (op == '?')
      diagnostico();
    else
      usb_uart_write("# comando desconocido. Usa Z, I1..I5, R, H o ?\n");
  }
}


/* USER CODE END 4 */

/**
  * @brief  This function is executed in case of error occurrence.
  * @retval None
  */
void Error_Handler(void)
{
  /* USER CODE BEGIN Error_Handler_Debug */
  /* User can add his own implementation to report the HAL error return state */
  __disable_irq();
  while (1)
  {
  }
  /* USER CODE END Error_Handler_Debug */
}
#ifdef USE_FULL_ASSERT
/**
  * @brief  Reports the name of the source file and the source line number
  *         where the assert_param error has occurred.
  * @param  file: pointer to the source file name
  * @param  line: assert_param error line source number
  * @retval None
  */
void assert_failed(uint8_t *file, uint32_t line)
{
  /* USER CODE BEGIN 6 */
  /* User can add his own implementation to report the file name and line number,
     ex: printf("Wrong parameters value: file %s on line %d\r\n", file, line) */
  /* USER CODE END 6 */
}
#endif /* USE_FULL_ASSERT */
