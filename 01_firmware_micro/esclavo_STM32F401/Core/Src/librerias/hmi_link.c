/*
 * hmi_link.c — protocolo con la HMI y arbitraje de mando del brazo esclavo (SOMBRA).
 * Tramas ASCII:  $CAMPO,CAMPO,...*HH\n   (HH = XOR de los bytes entre '$' y '*').
 * Angulos en DECIMAS de grado de motor (ver brazo_config.h).
 */
#include <ctype.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "hmi_link.h"
#include "hmi_port.h"

#ifndef FW_VERSION
#define FW_VERSION FW_VERSION_DEFAULT
#endif

typedef enum { M_IDLE, M_MANUAL, M_TELEOP, M_STOP, M_CAL } hl_mode_t;
static const char *const MODE_NAME[] = {"IDLE", "MANUAL", "TELEOP", "STOP", "CAL"};

static struct {
    hl_mode_t  mode;
    bool       armed, hold;
    bool       ok[N_JOINTS], hot[N_JOINTS], oor[N_JOINTS];   /* oor: lectura fuera del recorrido fisico */
    uint8_t    skip[N_JOINTS];
    servo_fb_t fb[N_JOINTS];
    uint32_t   last_pc, last_master, t_tel, t_status;
    int        rr;
} S;

/* ---------- utilidades ---------- */
static int div_round(long a, long b) { return (int)(a >= 0 ? (a + b / 2) / b : -((-a + b / 2) / b)); }
static int lim_dd(float deg) { return (int)(deg * 10.0f + (deg >= 0 ? 0.5f : -0.5f)); }
static int ticks_to_ddeg(int i, int t) { return DIR[i] * div_round((long)(t - ZERO_TICKS[i]) * 3600, 4096); }
static uint16_t ddeg_to_ticks(int i, int dd) {
    int lo = lim_dd(JOINTS[i].min_deg), hi = lim_dd(JOINTS[i].max_deg);
    if (dd < lo) dd = lo;
    if (dd > hi) dd = hi;                                  /* limites en grados */
    int t = ZERO_TICKS[i] + DIR[i] * div_round((long)dd * 4096, 3600);
    return (uint16_t)(t < 0 ? 0 : t > 4095 ? 4095 : t);    /* limites del servo */
}

/* Una lectura fuera del recorrido fisico medido (+- tolerancia) solo puede venir de un cero mal
 * calibrado: ordenar ese servo podria llevarlo por el lado equivocado, contra el tope mecanico. */
static bool fuera_de_rango(int i, int ticks) {
    int dd = ticks_to_ddeg(i, ticks);
    return dd < lim_dd(JOINTS[i].fis_min - RANGO_TOL_DEG) || dd > lim_dd(JOINTS[i].fis_max + RANGO_TOL_DEG);
}

/* Buffer circular de recepcion: escribe la interrupcion, lee hmi_link_poll */
static volatile uint8_t rxb[256];
static volatile uint8_t rx_head, rx_tail;
void hmi_link_rx_byte(uint8_t c) {
    uint8_t n = (uint8_t)(rx_head + 1);
    if (n != rx_tail) { rxb[rx_head] = c; rx_head = n; }
}

static void emit(const char *fmt, ...) {
    char b[128];
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(b + 1, sizeof b - 6, fmt, ap);
    va_end(ap);
    if (n < 0) return;
    if (n > (int)sizeof b - 7) n = (int)sizeof b - 7;
    uint8_t x = 0;
    for (int i = 1; i <= n; i++) x ^= (uint8_t)b[i];
    b[0] = '$';
    n += 1;
    n += snprintf(b + n, sizeof b - (size_t)n, "*%02X\n", x);
    port_pc_write(b, n);
}

static uint8_t ok_mask(void) {
    uint8_t m = 0;
    for (int i = 0; i < N_JOINTS; i++) if (S.ok[i]) m |= (uint8_t)(1u << i);
    return m;
}
static bool any_hot(void) { for (int i = 0; i < N_JOINTS; i++) if (S.hot[i]) return true; return false; }
/* Actualiza S.oor[i] con la ultima lectura y avisa una vez cuando un servo sale de su recorrido. */
static void revisar_rango(int i) {
    bool o = fuera_de_rango(i, S.fb[i].pos);
    if (o && !S.oor[i]) emit("ERR,RANGE,%d,%d", JOINTS[i].id, ticks_to_ddeg(i, S.fb[i].pos));
    S.oor[i] = o;
}
static void send_status(void) { emit("S,%s,%d,%02X,%d,%d", MODE_NAME[S.mode], S.armed, ok_mask(), S.hold, any_hot()); }

static void send_hello(void) {
    emit("HELLO,%s,%d", FW_VERSION, N_JOINTS);
    for (int i = 0; i < N_JOINTS; i++)
        emit("L,%d,%d,%s,%d,%d", i, JOINTS[i].id, JOINTS[i].name, lim_dd(JOINTS[i].min_deg), lim_dd(JOINTS[i].max_deg));
}

/* Congela el brazo: objetivo = posicion leida ahora, torque activo (salvo servos sobrecalentados). */
static void hold_all(void) {
    uint8_t ids[N_JOINTS]; uint16_t tk[N_JOINTS]; int n = 0;
    for (int i = 0; i < N_JOINTS; i++) {
        servo_fb_t f;
        S.ok[i] = port_servo_read(JOINTS[i].id, &f);
        if (!S.ok[i]) continue;
        S.fb[i] = f;
        revisar_rango(i);
        ids[n] = JOINTS[i].id;
        tk[n] = (uint16_t)(f.pos < 0 ? 0 : f.pos > 4095 ? 4095 : f.pos);
        n++;
    }
    if (n) port_servo_goal(ids, tk, n);
    for (int i = 0; i < N_JOINTS; i++)
        if (S.ok[i] && !S.hot[i]) port_servo_torque(JOINTS[i].id, true);
}

static void safe_stop(const char *why) {
    hold_all();
    S.mode = M_STOP; S.armed = false; S.hold = false;
    if (why) emit("ERR,%s", why);
    send_status();
}

static void set_goals_dd(const int dd[N_JOINTS], const bool use[N_JOINTS]) {
    uint8_t ids[N_JOINTS]; uint16_t tk[N_JOINTS]; int n = 0;
    for (int i = 0; i < N_JOINTS; i++) {
        if (!use[i] || S.hot[i] || !S.ok[i] || S.oor[i]) continue;   /* sin lectura valida: no se mueve */
        ids[n] = JOINTS[i].id; tk[n] = ddeg_to_ticks(i, dd[i]); n++;
    }
    if (n) port_servo_goal(ids, tk, n);
}

/* CAL,id: fija la pose actual como 2048 pasos.  INFO,id: lee offset y limites de angulo del servo.
 * id = 0 -> los seis. Solo en modo CAL (torque libre). Responde CALR / SVI por servo. */
static void cal_cmd(const char *arg, bool write) {
    char *e; long id = strtol(arg, &e, 10);
    if (e == arg || *e || id < 0 || id > 253) { emit("ERR,ARG,CAL"); return; }
    bool found = false;
    for (int i = 0; i < N_JOINTS; i++) {
        if (id != 0 && JOINTS[i].id != id) continue;
        found = true;
        uint8_t sid = JOINTS[i].id;
        if (write) {
            cal_res_t r;
            port_servo_calibrate(sid, &r);
            S.oor[i] = false; S.skip[i] = 0;
            emit("CALR,%d,%d,%d,%d,%d,%s,%d", sid, r.before, r.after, r.off_before, r.off_after, r.method, r.ok);
        } else {
            int off, lmin, lmax;
            if (port_servo_info(sid, &off, &lmin, &lmax)) emit("SVI,%d,%d,%d,%d", sid, off, lmin, lmax);
            else emit("SVI,%d,-", sid);
        }
    }
    if (!found) emit("ERR,ARG,CAL");
}

/* ---------- ordenes del PC ---------- */
static void handle(char *line, uint32_t now) {
    int L = (int)strlen(line);
    if (L < 4 || line[0] != '$' || line[L - 3] != '*' || !isxdigit((unsigned char)line[L - 2]) ||
        !isxdigit((unsigned char)line[L - 1])) { emit("ERR,FMT"); return; }
    uint8_t x = 0;
    for (int i = 1; i < L - 3; i++) x ^= (uint8_t)line[i];
    if (x != (uint8_t)strtol(line + L - 2, NULL, 16)) { emit("ERR,CKS"); return; }
    line[L - 3] = 0;
    S.last_pc = now;
    if (S.mode == M_MANUAL && S.hold) { S.hold = false; send_status(); }   /* volvieron las tramas */

    char *f[2 + N_JOINTS + 1]; int nf = 0;
    for (char *p = strtok(line + 1, ","); p && nf < (int)(sizeof f / sizeof *f); p = strtok(NULL, ",")) f[nf++] = p;
    if (!nf) { emit("ERR,FMT"); return; }

    if (!strcmp(f[0], "HB")) return;
    if (!strcmp(f[0], "HELLO")) { send_hello(); send_status(); return; }
    if (!strcmp(f[0], "STOP")) { safe_stop(NULL); return; }
    if (!strcmp(f[0], "MODE") && nf == 2) {
        int m = !strcmp(f[1], "IDLE") ? M_IDLE : !strcmp(f[1], "MANUAL") ? M_MANUAL : !strcmp(f[1], "TELEOP") ? M_TELEOP
              : !strcmp(f[1], "CAL") ? M_CAL : -1;
        if (m < 0) { emit("ERR,ARG,MODE"); return; }
        for (int i = 0; i < N_JOINTS; i++)
            if (S.hot[i]) {
                if (S.fb[i].temp_C > TEMP_MAX_C) { emit("ERR,TEMP,%d", JOINTS[i].id); return; }  /* sigue caliente */
                S.hot[i] = false;
            }
        hold_all();
        if (m == M_CAL)                   /* calibracion: torque libre para mover las articulaciones a mano */
            for (int i = 0; i < N_JOINTS; i++) port_servo_torque(JOINTS[i].id, false);
        S.mode = (hl_mode_t)m; S.armed = false; S.hold = false; S.last_master = now;
        send_status();
        return;
    }
    if (!strcmp(f[0], "LIM") && nf == 2) {
        if (S.mode != M_CAL) { emit("ERR,NOAUTH,LIM"); return; }
        char *e; long id = strtol(f[1], &e, 10);
        if (e == f[1] || *e || id < 1 || id > 253) { emit("ERR,ARG,LIM"); return; }
        for (int i = 0; i < N_JOINTS; i++) if (JOINTS[i].id == id) {
            int off, lmin, lmax;
            port_servo_unlimit((uint8_t)id);
            if (port_servo_info((uint8_t)id, &off, &lmin, &lmax)) emit("SVI,%ld,%d,%d,%d", id, off, lmin, lmax);
            else emit("SVI,%ld,-", id);
            return;
        }
        emit("ERR,ARG,LIM");
        return;
    }
    if ((!strcmp(f[0], "CAL") || !strcmp(f[0], "INFO")) && nf == 2) {
        if (S.mode != M_CAL) { emit("ERR,NOAUTH,%s", f[0]); return; }
        cal_cmd(f[1], f[0][0] == 'C');
        return;
    }
    if (!strcmp(f[0], "ARM") && nf == 2) {
        if (S.mode != M_MANUAL) { emit("ERR,NOAUTH,ARM"); return; }
        hold_all();                       /* habilitar o deshabilitar parte de la posicion real */
        S.armed = f[1][0] == '1';
        send_status();
        return;
    }
    if (!strcmp(f[0], "T") && nf == 2 + N_JOINTS) {
        if (S.mode != M_MANUAL || !S.armed) { emit("ERR,NOAUTH,%s", f[1]); return; }
        int dd[N_JOINTS]; bool use[N_JOINTS];
        for (int i = 0; i < N_JOINTS; i++) {   /* validar todo antes de mover nada */
            char *s = f[2 + i], *e;
            use[i] = strcmp(s, "-") != 0;
            if (!use[i]) continue;
            long v = strtol(s, &e, 10);
            if (e == s || *e || v < -36000 || v > 36000) { emit("ERR,ARG,%s", f[1]); return; }
            dd[i] = (int)v;
        }
        set_goals_dd(dd, use);
        emit("ACK,%s", f[1]);
        return;
    }
    emit("ERR,CMD");
}

void hmi_link_master_targets(const int16_t ddeg[N_JOINTS]) {
    if (S.mode != M_TELEOP) return;       /* exclusion: el maestro solo manda en TELEOP */
    S.last_master = port_ms();
    if (S.hold) { S.hold = false; send_status(); }
    int dd[N_JOINTS]; bool use[N_JOINTS];
    for (int i = 0; i < N_JOINTS; i++) { dd[i] = ddeg[i]; use[i] = true; }
    set_goals_dd(dd, use);
}

void hmi_link_init(void) {
    memset((void *)&S, 0, sizeof S);
    uint32_t now = port_ms();
    S.last_pc = S.last_master = S.t_tel = S.t_status = now;
    hold_all();                           /* arranca en IDLE con la posicion actual retenida */
    send_hello();
    send_status();
}

/* ---------- lazo principal ---------- */
void hmi_link_poll(void) {
    static char line[96]; static int ll; static bool drop;
    uint32_t now = port_ms();

    while (rx_tail != rx_head) {
        char c = (char)rxb[rx_tail];
        rx_tail = (uint8_t)(rx_tail + 1);
        if (c == '\r') continue;
        if (c == '\n') {
            if (drop) emit("ERR,LEN");
            else if (ll) { line[ll] = 0; handle(line, now); }
            ll = 0; drop = false;
        } else if (ll < (int)sizeof line - 1) line[ll++] = c;
        else drop = true;
    }

    /* Perdida de enlace con la fuente que tiene el mando */
    if (S.mode == M_MANUAL || S.mode == M_TELEOP) {
        bool manual = S.mode == M_MANUAL;
        uint32_t dt = now - (manual ? S.last_pc : S.last_master);
        if (dt > (manual ? PC_STOP_MS : MASTER_STOP_MS)) safe_stop(manual ? "WD" : "MWD");
        else if (!S.hold && dt > (manual ? PC_HOLD_MS : MASTER_HOLD_MS)) {
            hold_all(); S.hold = true;
            emit("ERR,%s", manual ? "HOLD" : "MHOLD");
            send_status();
        }
    }

    if (now - S.t_tel >= TEL_PERIOD_MS) {
        S.t_tel = now;
        char p[8 * N_JOINTS + 4]; int k = snprintf(p, sizeof p, "P");
        for (int i = 0; i < N_JOINTS; i++) {
            if (S.skip[i]) { S.skip[i]--; S.ok[i] = false; }
            else {
                S.ok[i] = port_servo_read(JOINTS[i].id, &S.fb[i]);
                if (!S.ok[i]) S.skip[i] = RETRY_EVERY;    /* no bloquear el lazo con un servo ausente */
            }
            if (S.ok[i]) {
                k += snprintf(p + k, sizeof p - (size_t)k, ",%d", ticks_to_ddeg(i, S.fb[i].pos));
                revisar_rango(i);
            }
            else k += snprintf(p + k, sizeof p - (size_t)k, ",-");
            if (S.ok[i] && !S.hot[i] && S.fb[i].temp_C > TEMP_MAX_C) {   /* sobretemperatura */
                S.hot[i] = true;
                port_servo_torque(JOINTS[i].id, false);
                char why[16];
                snprintf(why, sizeof why, "TEMP,%d", JOINTS[i].id);
                safe_stop(why);
            }
        }
        emit("%s", p);
        if (S.mode == M_CAL) {            /* pasos crudos de cada servo, para calibrar el cero */
            char kb[8 * N_JOINTS + 4]; int kk = snprintf(kb, sizeof kb, "K");
            for (int q = 0; q < N_JOINTS; q++) {
                if (S.ok[q]) kk += snprintf(kb + kk, sizeof kb - (size_t)kk, ",%d", S.fb[q].pos);
                else kk += snprintf(kb + kk, sizeof kb - (size_t)kk, ",-");
            }
            emit("%s", kb);
        }
        int i = S.rr; S.rr = (S.rr + 1) % N_JOINTS;     /* telemetria completa: un servo por ciclo */
        if (S.ok[i]) {
            servo_fb_t *b = &S.fb[i];
            emit("J,%d,%d,%d,%d,%d,%d,%d,%d,%d", i, JOINTS[i].id, b->pos, ticks_to_ddeg(i, b->pos),
                 b->speed, b->load, b->volt_dV, b->temp_C, b->current_mA);
        } else emit("J,%d,%d,-", i, JOINTS[i].id);
    }
    if (now - S.t_status >= STATUS_PERIOD_MS) { S.t_status = now; send_status(); }
}
