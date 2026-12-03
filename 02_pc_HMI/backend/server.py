#!/usr/bin/env python3
"""SOMBRA — backend HMI <-> STM32 esclavo.

- Sirve la HMI (carpeta ../hmi) y expone el WebSocket /ws (mensajes JSON).
- Habla con el STM32 por puerto serie (adaptador USB-UART en USART2) con el protocolo de PROTOCOLO.md.
- Valida cada orden (mando, límites, formato) antes de enviarla.

Uso:
    python server.py --serial COM5            (Windows; ver el puerto en el Administrador de dispositivos)
    python server.py --serial /dev/ttyUSB0    (Linux)
    python server.py --emular                 (sin hardware; todo se marca como EMULADOR)
"""
import argparse
import asyncio
import json
import math
import mimetypes
import socket
import threading
import time
from collections import deque
from pathlib import Path

from aiohttp import web, WSMsgType

import protocol as P

ROOT = Path(__file__).resolve().parent.parent
STALE_S = 1.0            # dato más viejo que esto = sin dato
OWNER_TIMEOUT_S = 1.0    # HMI con el mando sin latido -> STOP
TICK_S = 0.1             # difusión del estado a las HMI (10 Hz)
HB_S = 0.05              # latido hacia el STM32 (su retención salta a los 200 ms)
mimetypes.add_type('text/javascript', '.js')   # Windows a veces sirve .js como text/plain


class SerialLink:
    """Lee el puerto en un hilo y entrega líneas al bucle asyncio. Reintenta si el puerto falla."""

    def __init__(self, port, baud, on_line, on_state):
        self.port, self.baud, self.on_line, self.on_state = port, baud, on_line, on_state
        self.ser, self.lock = None, threading.Lock()
        self.loop = asyncio.get_running_loop()
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        import serial
        while True:
            try:
                with serial.Serial(self.port, self.baud, timeout=0.05) as s:
                    self.ser = s
                    self.loop.call_soon_threadsafe(self.on_state, True, None)
                    s.write(P.encode('HELLO'))
                    buf = b''
                    while True:
                        buf += s.read(512)
                        *lines, buf = buf.split(b'\n')
                        for ln in lines:
                            self.loop.call_soon_threadsafe(self.on_line, ln.decode('ascii', 'replace'))
                        if len(buf) > 512:
                            buf = b''
            except Exception as e:  # SerialException, OSError...
                self.ser = None
                self.loop.call_soon_threadsafe(self.on_state, False, str(e))
                time.sleep(2)

    def send(self, *fields):
        try:
            with self.lock:
                if self.ser:
                    self.ser.write(P.encode(*fields))
                    return True
        except Exception:
            pass
        return False


class Backend:
    def __init__(self, cfg, emulated):
        self.cfg, self.emulated = cfg, emulated
        self.joints = [dict(id=j['id'], name=j['name'], min=j['min'], max=j['max'], src='config') for j in cfg['joints']]
        self.n = len(self.joints)
        self.link = None
        self.clients = {}            # ws -> último mensaje recibido (monotonic)
        self.owner = None            # ws con el mando en MANUAL
        self.link_open, self.link_err, self.last_rx = False, None, 0.0
        self.fw, self.mode, self.armed, self.mask, self.hold, self.hot = None, None, False, 0, False, False
        self.pos, self.pos_t = [None] * self.n, 0.0
        self.servos = [None] * self.n
        self.ordered = [None] * self.n
        self.seq, self.arm_t, self.bad, self.cal_t = 0, 0.0, 0, 0.0
        # calibración del cero (modo CAL): pasos crudos, recorrido visto, resultados y datos de cada servo
        self.cal_owner = None
        self.raw, self.raw_t = [None] * self.n, 0.0
        self.cal_min, self.cal_max = [None] * self.n, [None] * self.n
        self.cal_res, self.cal_info = {}, {}
        self.p_times = deque(maxlen=200)
        self.events = []

    # ---------- enlace ----------
    def event(self, msg, level='info'):
        self.events = (self.events + [{'time': time.strftime('%H:%M:%S'), 'msg': msg, 'level': level}])[-30:]

    def connected(self):
        return self.link_open and time.monotonic() - self.last_rx < STALE_S

    def send(self, *fields):
        return bool(self.link) and self.link.send(*fields)

    def on_state(self, is_open, err):
        if is_open != self.link_open:
            self.event('Puerto abierto' if is_open else 'Puerto cerrado: %s' % err, 'info' if is_open else 'err')
        self.link_open, self.link_err = is_open, err

    def on_line(self, line):
        if not line.strip():
            return
        try:
            f = P.decode(line)
        except ValueError:
            self.bad += 1
            return
        now = self.last_rx = time.monotonic()
        k = f[0]
        try:
            if k == 'P' and len(f) == 1 + self.n:
                self.pos, self.pos_t = [None if v == '-' else int(v) / 10 for v in f[1:]], now
                self.p_times.append(now)
            elif k == 'K' and len(f) == 1 + self.n:
                self.raw, self.raw_t = [None if v == '-' else int(v) for v in f[1:]], now
                if self.mode == 'CAL':
                    for i, v in enumerate(self.raw):
                        if v is not None:
                            self.cal_min[i] = v if self.cal_min[i] is None else min(self.cal_min[i], v)
                            self.cal_max[i] = v if self.cal_max[i] is None else max(self.cal_max[i], v)
            elif k == 'CALR' and len(f) >= 8:
                sid = int(f[1]); before, after, ob, oa = map(int, f[2:6])
                self.cal_res[sid] = {'before': before, 'after': after, 'off_before': ob, 'off_after': oa,
                                     'method': f[6], 'ok': f[7] == '1', 't': now}
                i = next((q for q, j in enumerate(self.joints) if j['id'] == sid), None)
                if i is not None and f[7] == '1':
                    self.cal_min[i] = self.cal_max[i] = None      # los pasos cambiaron: el recorrido visto ya no vale
                self.event('Servo ID %d: cero fijado (%d → %d pasos)' % (sid, before, after) if f[7] == '1'
                           else 'Servo ID %d: NO quedó en 2048 (lee %d pasos)' % (sid, after) if before >= 0
                           else 'Servo ID %d no respondió: no se calibró' % sid, 'info' if f[7] == '1' else 'err')
            elif k == 'SVI' and len(f) >= 3:
                sid = int(f[1])
                self.cal_info[sid] = None if f[2] == '-' else {'offset': int(f[2]), 'lmin': int(f[3]), 'lmax': int(f[4])}
            elif k == 'S' and len(f) >= 6:
                mode, armed = f[1], f[2] == '1'
                if armed and not self.armed:
                    self.ordered = self.reported()      # al habilitar, la orden parte de la posición real
                if mode != 'MANUAL' or not armed:
                    self.ordered = [None] * self.n
                if self.owner is not None and (mode != self.mode or (self.armed and not armed)):
                    self.owner = None
                if mode == 'CAL' and self.mode != 'CAL':          # entrada a calibración: recorridos desde cero
                    self.cal_min, self.cal_max = [None] * self.n, [None] * self.n
                    self.cal_res, self.cal_info = {}, {}
                    self.send('INFO', 0)
                if mode != 'CAL' and self.mode == 'CAL':          # salió de CAL (el aviso de «sin confirmar» lo da tick)
                    self.cal_owner = None
                if mode == 'STOP' and self.mode not in (None, 'STOP'):
                    self.event('PARADA SEGURA: el STM32 retiene la posición', 'err')
                self.mode, self.armed, self.mask = mode, armed, int(f[3], 16)
                self.hold, self.hot = f[4] == '1', f[5] == '1'
            elif k == 'J' and len(f) >= 4:
                i = int(f[1])
                if 0 <= i < self.n:
                    s = {'id': int(f[2]), 'ok': len(f) >= 10, 't': now}
                    if s['ok']:
                        ticks, ddeg, speed, load, dv, temp, ma = map(P.int_or_none, f[3:10])
                        s.update(ticks=ticks, deg=None if ddeg is None else ddeg / 10, speed=speed, load=load,
                                 volt=None if dv is None else dv / 10, temp=temp, curr=ma)
                    self.servos[i] = s
            elif k == 'L' and len(f) >= 6:
                i = int(f[1])
                if 0 <= i < self.n:
                    j = self.joints[i]
                    new = dict(id=int(f[2]), name=f[3], min=int(f[4]) / 10, max=int(f[5]) / 10, src='stm32')
                    c = self.cfg['joints'][i]
                    if (new['id'], new['min'], new['max']) != (c['id'], c['min'], c['max']):
                        self.event('Límites de %s en el STM32 (%g…%g°) distintos de brazo.json: mandan los del STM32'
                                   % (new['name'], new['min'], new['max']), 'warn')
                    j.update(new)
            elif k == 'HELLO':
                self.fw = f[1]
                if 'sim' in f[1] or 'emul' in f[1]:
                    self.emulated = True
                self.event('STM32 identificado: firmware %s' % f[1])
            elif k == 'ERR':
                self.event('STM32: ' + P.err_text(f[1:]), 'warn' if f[1] in ('HOLD', 'MHOLD', 'NOAUTH') else 'err')
        except (ValueError, IndexError):
            self.bad += 1

    # ---------- datos derivados ----------
    def reported(self):
        fresh = time.monotonic() - self.pos_t < STALE_S
        return [p if fresh else None for p in self.pos]

    def state_for(self, ws):
        now, conn = time.monotonic(), self.connected()
        while self.p_times and now - self.p_times[0] > 1.0:
            self.p_times.popleft()
        servos = [None if s is None else {**{k: v for k, v in s.items() if k != 't'}, 'age': round(now - s['t'], 2)}
                  for s in self.servos]
        return {
            't': 'state',
            'link': {'status': 'connected' if conn else 'stale' if self.link_open else 'disconnected',
                     'port': getattr(self.link, 'port', None), 'emulated': self.emulated, 'fw': self.fw,
                     'error': self.link_err, 'rate_hz': len(self.p_times), 'bad': self.bad,
                     'age_ms': round((now - self.last_rx) * 1000) if self.last_rx else None},
            'mcu': {'mode': self.mode, 'armed': self.armed, 'mask': self.mask,
                    'hold': self.hold, 'overtemp': self.hot} if conn else None,
            'you_own': self.owner is ws, 'other_owns': self.owner not in (None, ws),
            'joints': self.joints, 'servos': servos, 'reported': self.reported(),
            'ordered': self.ordered if conn and self.mode == 'MANUAL' and self.armed else None,
            'cal': self.cal_state(ws, now) if conn and self.mode == 'CAL' else None,
            'events': self.events[-8:],
        }

    def cal_state(self, ws, now):
        fresh = now - self.raw_t < STALE_S
        return {'you_own': self.cal_owner is ws, 'other_owns': self.cal_owner not in (None, ws),
                'raw': self.raw if fresh else [None] * self.n, 'min': self.cal_min, 'max': self.cal_max,
                'res': {str(k): {**{a: b for a, b in v.items() if a != 't'}, 'ago': round(now - v['t'], 1)}
                        for k, v in self.cal_res.items()},
                'info': {str(k): v for k, v in self.cal_info.items()}}

    # ---------- órdenes de la HMI ----------
    def handle(self, ws, m):
        t = m.get('t')
        self.clients[ws] = time.monotonic()
        if t == 'hb':
            return
        if t == 'stop':                                      # siempre permitido
            self.owner = self.cal_owner = None
            if not self.send('STOP'):
                raise ValueError('PARO NO enviado: puerto serie cerrado')
            self.event('PARO enviado desde la HMI', 'err')
            return
        if not self.connected():
            raise ValueError('sin enlace con el STM32')
        if t == 'set_mode':
            mode = m.get('mode')
            if mode not in ('IDLE', 'TELEOP', 'MANUAL', 'CAL'):
                raise ValueError('modo inválido')
            if self.mode == 'CAL' and self.cal_owner not in (None, ws):
                raise ValueError('otra HMI está calibrando')
            if mode == 'CAL' and self.owner not in (None, ws):
                raise ValueError('otra HMI tiene el mando del robot')
            self.owner, self.ordered = None, [None] * self.n
            self.cal_owner = ws if mode == 'CAL' else None
            self.cal_t = time.monotonic()
            self.send('MODE', mode)
        elif t == 'cal':                                     # fijar el cero: la pose actual del servo pasa a 2048 pasos
            if self.mode != 'CAL' or self.cal_owner is not ws:
                raise ValueError('calibrar solo desde el modo Calibración confirmado por el STM32')
            sid = m.get('id')
            if isinstance(sid, bool) or not isinstance(sid, int) or not (sid == 0 or any(j['id'] == sid for j in self.joints)):
                raise ValueError('ID de servo inválido')
            self.send('CAL', sid)
        elif t == 'cal_limits':                              # limites de ángulo del servo = 0..4095
            if self.mode != 'CAL' or self.cal_owner is not ws:
                raise ValueError('solo desde el modo Calibración')
            sid = m.get('id')
            if isinstance(sid, bool) or not isinstance(sid, int) or not any(j['id'] == sid for j in self.joints):
                raise ValueError('ID de servo inválido')
            self.send('LIM', sid)
        elif t == 'cal_reset':                               # volver a medir el recorrido
            if self.mode != 'CAL' or self.cal_owner is not ws:
                raise ValueError('solo desde el modo Calibración')
            sid = m.get('id', 0)
            for i, j in enumerate(self.joints):
                if sid in (0, j['id']):
                    self.cal_min[i] = self.cal_max[i] = None
        elif t == 'arm':
            if self.mode != 'MANUAL':
                raise ValueError('habilitar solo con el modo HMI → Robot confirmado por el STM32')
            if self.owner not in (None, ws):
                raise ValueError('otra HMI tiene el mando')
            on = m.get('on') is True
            self.owner, self.arm_t = (ws if on else None), time.monotonic()
            self.send('ARM', 1 if on else 0)
        elif t == 'target':
            self.target(ws, m.get('deg'))
        else:
            raise ValueError('mensaje desconocido')

    def target(self, ws, deg):
        if ws is not self.owner or self.mode != 'MANUAL' or not self.armed:
            raise ValueError('sin autorización para ordenar')
        if not isinstance(deg, list) or len(deg) != self.n:
            raise ValueError('se esperaban %d valores' % self.n)
        out, vals = [], []
        for i, v in enumerate(deg):                           # validar todo antes de enviar
            if v is None:
                out.append('-'); vals.append(None); continue
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
                raise ValueError('%s: valor inválido' % self.joints[i]['name'])
            v = min(max(float(v), self.joints[i]['min']), self.joints[i]['max'])
            out.append(round(v * 10)); vals.append(round(v, 1))
        self.seq = (self.seq + 1) % 10000
        if not self.send('T', self.seq, *out):
            raise ValueError('no enviado: puerto serie cerrado')
        self.ordered = [v if v is not None else o for v, o in zip(vals, self.ordered)]

    def disconnect(self, ws):
        self.clients.pop(ws, None)
        if self.cal_owner is ws:
            self.cal_owner = None
            if self.mode == 'CAL' and self.send('STOP'):
                self.event('La HMI que calibraba se desconectó: PARO enviado (el brazo se retiene con torque)', 'err')
        if self.owner is ws:
            self.owner = None
            if self.mode == 'MANUAL' and self.send('STOP'):
                self.event('La HMI con el mando se desconectó: PARO enviado', 'err')

    def tick(self):
        now = time.monotonic()
        if self.cal_owner is not None and self.mode == 'CAL' and now - self.clients.get(self.cal_owner, 0) > OWNER_TIMEOUT_S:
            self.cal_owner = None
            self.send('STOP')
            self.event('La HMI que calibraba dejó de responder: PARO enviado (el brazo se retiene con torque)', 'err')
        if self.cal_owner is not None and self.mode != 'CAL' and now - self.cal_t > 2.0:
            self.cal_owner = None
            self.event('El STM32 no confirmó el modo Calibración', 'warn')
        if self.owner is not None and not self.armed and now - self.arm_t > 1.0:
            self.owner = None
            self.event('El STM32 no confirmó la habilitación', 'warn')
        if self.mode == 'MANUAL' and self.connected() and self.owner is not None \
                and now - self.clients.get(self.owner, 0) > OWNER_TIMEOUT_S:
            self.owner = None
            self.send('STOP')
            self.event('La HMI con el mando dejó de responder: PARO enviado', 'err')

    def any_client_alive(self):
        now = time.monotonic()
        return any(now - t < OWNER_TIMEOUT_S for t in self.clients.values())


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return 'IP_DE_ESTA_PC'


async def main(args):
    cfg = json.loads((ROOT / 'hmi' / 'config' / 'brazo.json').read_text(encoding='utf-8'))
    be = Backend(cfg, emulated=args.emular)
    if args.emular:
        from emulator import EmulatedLink
        be.link = EmulatedLink(cfg['joints'], be.on_line, be.on_state)
    else:
        be.link = SerialLink(args.serial, args.baud, be.on_line, be.on_state)

    async def ws_handler(req):
        ws = web.WebSocketResponse(heartbeat=5)
        await ws.prepare(req)
        be.clients[ws] = time.monotonic()
        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                try:
                    m = json.loads(msg.data)
                    if not isinstance(m, dict):
                        raise ValueError('mensaje inválido')
                    be.handle(ws, m)
                    if m.get('t') != 'hb':
                        await ws.send_json(be.state_for(ws))
                except (ValueError, TypeError) as e:
                    await ws.send_json({'t': 'error', 'msg': str(e)})
        finally:
            be.disconnect(ws)
        return ws

    async def heartbeat():
        while True:
            await asyncio.sleep(HB_S)
            if be.mode == 'MANUAL' and be.connected() and be.any_client_alive():
                be.send('HB')                     # mantiene vivo el watchdog del STM32

    app = web.Application()
    app.router.add_get('/ws', ws_handler)
    app.router.add_get('/', lambda r: web.FileResponse(ROOT / 'hmi' / 'index.html'))
    app.router.add_static('/', ROOT / 'hmi')
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, args.host, args.port).start()
    print('SOMBRA HMI  ->  PC: http://localhost:%d   |   tablet: http://%s:%d' % (args.port, lan_ip(), args.port))
    print('Enlace:', 'EMULADOR (sin hardware)' if args.emular else '%s @ %d baud' % (args.serial, args.baud))
    asyncio.get_running_loop().create_task(heartbeat())
    while True:
        await asyncio.sleep(TICK_S)
        be.tick()
        for ws in list(be.clients):
            try:
                await ws.send_json(be.state_for(ws))
            except Exception:
                pass


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument('--serial', help='puerto del adaptador USB-UART (COM5, /dev/ttyUSB0...)')
    g.add_argument('--emular', action='store_true', help='sin hardware: STM32 emulado')
    ap.add_argument('--baud', type=int, default=115200, help='debe coincidir con USART2 del STM32 (115200)')
    ap.add_argument('--host', default='0.0.0.0')
    ap.add_argument('--port', type=int, default=8000)
    try:
        asyncio.run(main(ap.parse_args()))
    except KeyboardInterrupt:
        pass
