/*
 * brazo_config.c — tabla de articulaciones del brazo esclavo (SOMBRA).
 */
#include "brazo_config.h"

/* Base (ID 1) -> pinza (ID 6). El firmware NUNCA ordena fuera de [min, max].
 * min/max  = limites de trabajo (~3 grados dentro del recorrido fisico).
 * fis_*    = recorrido fisico medido entre topes (calibracion del 2026-11-02).
 *            Una lectura fuera de el (+-RANGO_TOL_DEG) significa cero mal calibrado:
 *            ese servo no se mueve y se avisa a la HMI (ERR,RANGE).
 *
 *   id  nombre            min     max    fis_min  fis_max */
const JointCfg JOINTS[N_JOINTS] = {
    {1, "shoulder_pan",  -100.0f, 100.0f, -115.8f, 121.8f},
    {2, "shoulder_lift",  -66.0f,  67.0f,  -69.7f,  70.9f},
    {3, "elbow_flex",     -93.0f,  95.0f,  -96.2f,  98.0f},
    {4, "wrist_flex",     -80.0f,  73.0f, -100.3f,  76.9f},
    {5, "wrist_roll",    -142.0f, 170.0f, -145.3f, 189.5f},
    {6, "gripper",         -5.0f,  90.0f,  -37.5f,  93.5f},
};

/* Grados de motor:  grados = DIR * (pasos - ZERO) * 360 / 4096
 * ZERO = 2048 en los seis: cada servo se calibra para que su pose de 0 grados lea 2048
 * (CALIBRAR_CERO en main.c, README 2.4). Asi ningun recorrido cruza el paso 0/4095. */
const int16_t ZERO_TICKS[N_JOINTS] = {2048, 2048, 2048, 2048, 2048, 2048};
const int8_t  DIR[N_JOINTS]        = {1, 1, 1, 1, 1, 1};
