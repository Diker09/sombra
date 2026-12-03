"""STM32 EMULADO en la PC para probar la HMI sin hardware. Sigue las reglas del firmware (hmi_link.c).
Solo emula la POSICION (a 60 grados/s). Voltaje, temperatura, corriente y carga se envian como '-' (sin dato):
nunca se inventan. El backend marca todo lo que viene de aqui como EMULADO."""
import asyncio
import math
import time
import protocol as P

SPEED_DDEG_S = 598            # 680 pasos/s = 59.8 grados/s, igual que SERVO_SPEED del firmware
PC_HOLD_S, PC_STOP_S = 0.2, 2.0
MASTER_HOLD_S, MASTER_STOP_S = 0.1, 2.0


class EmulatedLink:
    port = 'emulador'

    def __init__(self, joints, on_line, on_state):
        self.j, self.on_line = joints, on_line
        self.n = len(joints)
        self.mode, self.armed, self.hold = 'IDLE', False, False
        self.pos = [max(j['min'], min(j['max'], 0)) * 10 for j in joints]   # decimas de grado
        self.goal = self.pos[:]
        self.shift = [0.0] * self.n          # CAL: cero fijado por el usuario (decimas de grado)
        self.off = [0] * self.n              # CAL: offset 0x1F simulado
        self.t_cal = 0.0
        self.last_pc = self.last_master = time.monotonic()
        loop = asyncio.get_running_loop()
        loop.call_soon(on_state, True, None)
        self._task = loop.create_task(self._run())
        self._hello()

    def _emit(self, *f):
        asyncio.get_running_loop().call_soon(self.on_line, P.encode(*f).decode())

    def _hello(self):
        self._emit('HELLO', '0.3-emulador', self.n)
        for i, j in enumerate(self.j):
            self._emit('L', i, j['id'], j['name'], j['min'] * 10, j['max'] * 10)
        self._status()

    def _status(self):
        self._emit('S', self.mode, int(self.armed), '%02X' % ((1 << self.n) - 1), int(self.hold), 0)

    def _freeze(self):
        self.goal = [round(p) for p in self.pos]

    def _stop(self, why=None):
        self._freeze(); self.mode, self.armed, self.hold = 'STOP', False, False
        if why:
            self._emit('ERR', why)
        self._status()

    def send(self, *fields):
        f = [str(x) for x in fields]
        self.last_pc = time.monotonic()
        if self.mode == 'MANUAL' and self.hold:
            self.hold = False; self._status()
        c = f[0]
        if c == 'MODE':
            self._freeze(); self.mode, self.armed, self.hold = f[1], False, False
            if self.mode == 'CAL':
                self.t_cal = time.monotonic()
            self.last_master = self.last_pc; self._status()
        elif c == 'ARM':
            if self.mode != 'MANUAL':
                self._emit('ERR', 'NOAUTH', 'ARM')
            else:
                self._freeze(); self.armed = f[1] == '1'; self._status()
        elif c == 'T':
            if self.mode == 'MANUAL' and self.armed:
                for i, v in enumerate(f[2:]):
                    if v != '-':
                        self.goal[i] = max(self.j[i]['min'] * 10, min(self.j[i]['max'] * 10, int(v)))
                self._emit('ACK', f[1])
            else:
                self._emit('ERR', 'NOAUTH', f[1])
        elif c == 'LIM':
            if self.mode != 'CAL':
                self._emit('ERR', 'NOAUTH', c)
            else:
                i = next((q for q, j in enumerate(self.j) if str(j['id']) == f[1]), None)
                if i is not None:
                    self._emit('SVI', f[1], self.off[i], 0, 4095)
        elif c in ('CAL', 'INFO'):
            if self.mode != 'CAL':
                self._emit('ERR', 'NOAUTH', c)
            else:
                for i, j in enumerate(self.j):
                    if int(f[1]) not in (0, j['id']):
                        continue
                    if c == 'INFO':
                        self._emit('SVI', j['id'], self.off[i], 0, 4095)
                        continue
                    before = self._raw(i)
                    self.shift[i] = self._hand(i)          # la pose actual pasa a ser el cero
                    self.pos[i] = self.goal[i] = 0.0
                    self.off[i] = max(-2047, min(2047, self.off[i] + before - 2048))
                    self._emit('CALR', j['id'], before, 2048, 0, self.off[i], '128', 1)
        elif c == 'STOP':
            self._stop()
        elif c == 'HELLO':
            self._hello()
        return True

    def _raw(self, i):
        return round(2048 + self.pos[i] * 4096 / 3600)

    def _hand(self, i):
        """Movimiento emulado 'a mano' de la articulacion i (solo en CAL): barrido lento dentro de sus limites."""
        j = self.j[i]
        lo, hi = j['min'] * 10, j['max'] * 10
        return (lo + hi) / 2 + (hi - lo) / 2 * 0.95 * math.sin((time.monotonic() - self.t_cal) * 0.35 + i * 1.1)

    async def _run(self):
        rr, t_status, last = 0, 0.0, time.monotonic()
        while True:
            await asyncio.sleep(0.04)
            now = time.monotonic(); dt = now - last; last = now
            if self.mode in ('MANUAL', 'TELEOP'):
                manual = self.mode == 'MANUAL'
                silent = now - (self.last_pc if manual else self.last_master)
                if silent > (PC_STOP_S if manual else MASTER_STOP_S):
                    self._stop('WD' if manual else 'MWD')
                elif not self.hold and silent > (PC_HOLD_S if manual else MASTER_HOLD_S):
                    self._freeze(); self.hold = True
                    self._emit('ERR', 'HOLD' if manual else 'MHOLD'); self._status()
            step = SPEED_DDEG_S * dt
            if self.mode == 'CAL':                 # torque libre: la articulacion la mueve "la mano" emulada
                self.pos = [self._hand(i) - self.shift[i] for i in range(self.n)]
                self.goal = [round(p) for p in self.pos]
            else:
                self.pos = [p + max(-step, min(step, g - p)) for p, g in zip(self.pos, self.goal)]
            self._emit('P', *[round(p) for p in self.pos])
            if self.mode == 'CAL':
                self._emit('K', *[self._raw(i) for i in range(self.n)])
            self._emit('J', rr, self.j[rr]['id'], round(2048 + self.pos[rr] * 4096 / 3600), round(self.pos[rr]),
                       '-', '-', '-', '-', '-')
            rr = (rr + 1) % self.n
            if now - t_status >= 0.1:
                t_status = now; self._status()
