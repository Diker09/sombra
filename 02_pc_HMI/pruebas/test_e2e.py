#!/usr/bin/env python3
"""Prueba extremo a extremo SIN hardware (Linux/macOS, requiere gcc):
firmware real (hmi_link.c + brazo_config.c) compilado en la PC con un bus de servos simulado
<-- puerto serie virtual (pty) --> backend/server.py <-- WebSocket --> dos clientes HMI.
Uso: python3 pruebas/test_e2e.py"""
import asyncio, json, os, subprocess, sys, time, tty
from pathlib import Path
import aiohttp

ROOT = Path(__file__).resolve().parent.parent
FW, PORT = ROOT.parent / '01_firmware_micro' / 'esclavo_STM32F401', 8765   # ruta adaptada al paquete de entrega
LIB = FW / 'Core' / 'Src' / 'librerias'
sys.path.insert(0, str(ROOT / 'backend'))
import protocol as P  # noqa: E402

fails = 0
def check(name, cond, extra=''):
    global fails
    fails += not cond
    print(('PASS ' if cond else 'FAIL ') + name + (' -> %s' % (extra,) if extra != '' and not cond else ''))

def build():
    exe = FW / 'test' / 'host_sim'
    subprocess.run(['gcc', '-std=c11', '-Wall', '-Wextra', '-Werror', '-O2', '-DFW_VERSION="0.3-hostsim"', '-o', str(exe),
                    str(FW / 'test' / 'host_sim.c'), str(LIB / 'hmi_link.c'), str(LIB / 'brazo_config.c')], check=True)
    return exe

def lines_of(exe, args, script, wait):
    p = subprocess.Popen([str(exe), *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    for item in script:
        if isinstance(item, (int, float)): time.sleep(item)
        else: p.stdin.write(item); p.stdin.flush()
    time.sleep(wait); p.stdin.close(); out = p.stdout.read1(1 << 20).decode(); p.kill()
    return out.splitlines()

def firmware_only(exe):
    L = lines_of(exe, [], [P.encode('MODE', 'MANUAL'), b'$MODE,MANUAL*00\n'], 0.4)
    check('firmware: rechaza checksum malo', any(l.startswith('$ERR,CKS') for l in L))
    check('firmware: envia los limites de brazo_config.c', '$L,2,3,elbow_flex,-930,950' in '\n'.join(L))
    check('firmware: sin tramas 200 ms en MANUAL -> retencion', any(l.startswith('$ERR,HOLD') for l in L))
    check('firmware: todas las tramas con checksum valido', all(_ok(l) for l in L if l))
    L = lines_of(exe, [], [P.encode('MODE', 'MANUAL')], 2.4)
    check('firmware: sin tramas 2 s -> PARADA SEGURA', any(l.startswith('$ERR,WD') for l in L)
          and any(l.startswith('$S,STOP') for l in L))
    L = lines_of(exe, [], [P.encode('MODE', 'MANUAL'), P.encode('ARM', 1), P.encode('T', 1, 99999, *['-'] * 5)], 0.1)
    check('firmware: valor absurdo rechazado (ERR,ARG)', any(l.startswith('$ERR,ARG,1') for l in L))
    L = lines_of(exe, ['-1', '3'], [P.encode('HB')] + [x for _ in range(10) for x in (0.2, P.encode('HB'))], 0.2)
    check('firmware: sobretemperatura -> ERR,TEMP y PARADA SEGURA', any(l.startswith('$ERR,TEMP,3') for l in L)
          and any(l.startswith('$S,STOP,0,3F,0,1') for l in L))
    hb = [x for _ in range(6) for x in (0.1, P.encode('HB'))]
    L = lines_of(exe, ['-1', '-1', '1'], [P.encode('MODE', 'MANUAL'), P.encode('ARM', 1),
                                          P.encode('T', 1, 0, 100, '-', '-', '-', '-')] + hb, 0.1)
    pos = [P.decode(l)[1:3] for l in L if l.startswith('$P,')]
    check('firmware: lectura fuera del recorrido fisico -> ERR,RANGE', any(l.startswith('$ERR,RANGE,1,-1406') for l in L))
    check('firmware: servo fuera de rango no se mueve; los demas si', pos and pos[-1] == ['-1406', '100'], pos[-1:] )

def _ok(l):
    try: P.decode(l); return True
    except ValueError: return False

async def until(get, cond, timeout=3.0):
    t0 = time.monotonic()
    while time.monotonic() - t0 < timeout:
        s = get()
        if s and cond(s): return s
        await asyncio.sleep(0.05)
    return get()

async def e2e(exe):
    master, slave = os.openpty(); tty.setraw(slave)
    sim = subprocess.Popen([str(exe), '6'], stdin=master, stdout=master)
    be = subprocess.Popen([sys.executable, str(ROOT / 'backend' / 'server.py'), '--serial', os.ttyname(slave),
                           '--port', str(PORT)], stdout=subprocess.DEVNULL)
    try:
        await asyncio.sleep(1.0)
        async with aiohttp.ClientSession() as http:
            r = await http.get('http://localhost:%d/js/main.js' % PORT)
            check('backend sirve la HMI con MIME de JS', r.status == 200 and 'javascript' in r.headers['Content-Type'])
            A, B = await http.ws_connect('ws://localhost:%d/ws' % PORT), await http.ws_connect('ws://localhost:%d/ws' % PORT)
            st = {'A': None, 'B': None}; errs = {'A': [], 'B': []}; hb = {'A': True}
            async def reader(ws, k):
                async for m in ws:
                    d = json.loads(m.data)
                    if d['t'] == 'state': st[k] = d
                    else: errs[k].append(d['msg'])
            async def beat():
                while True:
                    if hb['A']: await A.send_json({'t': 'hb'})
                    await B.send_json({'t': 'hb'}); await asyncio.sleep(0.25)
            tasks = [asyncio.create_task(x) for x in (reader(A, 'A'), reader(B, 'B'), beat())]
            g = lambda: st['A']
            s = await until(g, lambda s: s['link']['status'] == 'connected' and s['mcu'] and all(x for x in s['servos']))
            check('enlace conectado', s['link']['status'] == 'connected', s['link'])
            check('firmware de prueba marcado como EMULADO', s['link']['emulated'] is True)
            check('limites recibidos del STM32', s['joints'][2] == {'id': 3, 'name': 'elbow_flex', 'min': -93, 'max': 95, 'src': 'stm32'}, s['joints'][2])
            check('servo ID 6 ausente: mascara 1F y gripper sin dato', s['mcu']['mask'] == 0x1F and s['reported'][5] is None and s['servos'][5]['ok'] is False)
            check('posicion real en grados (elbow_flex = 45°)', s['reported'][2] == 45.0, s['reported'])
            sv = next(x for x in s['servos'] if x and x['ok'] and x['id'] == 1)
            check('telemetria: voltaje en V, temperatura, corriente', sv['volt'] == 12.1 and sv['temp'] == 31 and sv['curr'] == 45, sv)
            await asyncio.sleep(1.2)
            check('tasa de posicion ~25 Hz', 18 <= st['A']['link']['rate_hz'] <= 30, st['A']['link']['rate_hz'])

            await A.send_json({'t': 'set_mode', 'mode': 'TELEOP'})
            s = await until(g, lambda s: s['mcu']['mode'] == 'TELEOP')
            check('TELEOP confirmado por el STM32', s['mcu']['mode'] == 'TELEOP')
            await A.send_json({'t': 'arm', 'on': True}); await asyncio.sleep(0.3)
            check('en TELEOP la HMI no puede habilitarse', any('HMI → Robot' in e for e in errs['A']), errs['A'])
            s = await until(g, lambda s: s['mcu']['hold'])
            check('sin maestro >100 ms -> retencion', s['mcu']['hold'] is True)
            s = await until(g, lambda s: s['mcu']['mode'] == 'STOP', 3)
            check('sin maestro >2 s -> PARADA SEGURA', s['mcu']['mode'] == 'STOP')

            await A.send_json({'t': 'set_mode', 'mode': 'MANUAL'})
            s = await until(g, lambda s: s['mcu']['mode'] == 'MANUAL')
            check('rearme: MODE sale de PARADA SEGURA', s['mcu']['mode'] == 'MANUAL')
            await A.send_json({'t': 'target', 'deg': [10] + [None] * 5}); await asyncio.sleep(0.3)
            check('sin habilitar no se aceptan ordenes', any('autorización' in e for e in errs['A']), errs['A'])
            await A.send_json({'t': 'arm', 'on': True})
            s = await until(g, lambda s: s['mcu']['armed'] and s['you_own'])
            check('habilitado: A tiene el mando, B no', s['you_own'] and st['B']['other_owns'])
            check('al habilitar, la orden = posicion real (sin salto)', s['ordered'][2] == 45.0, s['ordered'])
            await B.send_json({'t': 'target', 'deg': [50] + [None] * 5}); await asyncio.sleep(0.2)
            check('B no puede ordenar', any('autorización' in e for e in errs['B']), errs['B'])
            await A.send_json({'t': 'target', 'deg': [30, None, None, None, None, None]})
            t0 = time.monotonic()
            s = await until(g, lambda s: s['reported'][0] is not None and abs(s['reported'][0] - 30) <= 0.2, 3)
            dt = time.monotonic() - t0
            check('shoulder_pan llega a 30° (HMI -> STM32 -> servo -> reporte)', abs(s['reported'][0] - 30) <= 0.2, s['reported'][0])
            check('velocidad limitada a ~60°/s (30° en >= 0.45 s)', dt >= 0.45, round(dt, 2))
            await A.send_json({'t': 'target', 'deg': [None, None, 200, None, None, None]}); await asyncio.sleep(0.2)
            check('orden fuera de limite se recorta (elbow 200 -> 95)', st['A']['ordered'][2] == 95, st['A']['ordered'])
            s = await until(g, lambda s: s['reported'][2] is not None and s['reported'][2] >= 94.9, 3)
            check('el servo no pasa del limite (elbow <= 95°)', 94.9 <= s['reported'][2] <= 95.1, s['reported'][2])
            await A.send_json({'t': 'target', 'deg': ['x'] + [None] * 5}); await asyncio.sleep(0.2)
            check('valor no numerico rechazado', any('inválido' in e for e in errs['A']))

            await A.send_json({'t': 'target', 'deg': [-90] + [None] * 5}); await asyncio.sleep(0.3)
            await A.send_json({'t': 'stop'})
            s = await until(g, lambda s: s['mcu']['mode'] == 'STOP')
            check('PARO -> PARADA SEGURA y sin mando', s['mcu']['mode'] == 'STOP' and not s['mcu']['armed'] and not s['you_own'])
            await asyncio.sleep(0.2); p1 = st['A']['reported'][0]; await asyncio.sleep(0.5)
            check('tras PARO el brazo queda congelado (no sigue a -90°)', abs(st['A']['reported'][0] - p1) <= 0.2 and p1 > -80, (p1, st['A']['reported'][0]))

            await A.send_json({'t': 'set_mode', 'mode': 'MANUAL'}); await until(g, lambda s: s['mcu']['mode'] == 'MANUAL')
            await A.send_json({'t': 'arm', 'on': True}); await until(g, lambda s: s['mcu']['armed'])
            hb['A'] = False
            s = await until(g, lambda s: s['mcu']['mode'] == 'STOP', 3)
            check('HMI con mando sin latido -> PARO automatico', s['mcu']['mode'] == 'STOP'
                  and any('dejó de responder' in e['msg'] for e in st['B']['events']))
            for t in tasks: t.cancel()
    finally:
        be.kill(); sim.kill()

async def emulator():
    be = subprocess.Popen([sys.executable, str(ROOT / 'backend' / 'server.py'), '--emular', '--port', str(PORT + 1)], stdout=subprocess.DEVNULL)
    try:
        await asyncio.sleep(1.0)
        async with aiohttp.ClientSession() as http:
            ws = await http.ws_connect('ws://localhost:%d/ws' % (PORT + 1)); st = {}
            async def reader():
                async for m in ws:
                    d = json.loads(m.data)
                    if d['t'] == 'state': st['s'] = d
            async def beat():
                while True: await ws.send_json({'t': 'hb'}); await asyncio.sleep(0.25)
            tasks = [asyncio.create_task(reader()), asyncio.create_task(beat())]
            g = lambda: st.get('s')
            s = await until(g, lambda s: s['mcu'] and all(s['servos']))
            check('--emular: marcado como EMULADOR', s['link']['emulated'] and s['link']['port'] == 'emulador')
            check('--emular: no inventa voltaje/temperatura/corriente', all(x['volt'] is None and x['temp'] is None and x['curr'] is None for x in s['servos']))
            await ws.send_json({'t': 'set_mode', 'mode': 'MANUAL'}); await until(g, lambda s: s['mcu']['mode'] == 'MANUAL')
            await ws.send_json({'t': 'arm', 'on': True}); await until(g, lambda s: s['mcu']['armed'])
            await ws.send_json({'t': 'target', 'deg': [None, None, 60, None, None, None]})
            s = await until(g, lambda s: s['reported'][2] is not None and abs(s['reported'][2] - 60) < 0.2, 3)
            check('--emular: elbow_flex llega a 60°', abs(s['reported'][2] - 60) < 0.2, s['reported'])
            for t in tasks: t.cancel()
    finally:
        be.kill()

async def calibration(exe):
    """Modo CAL: pasos crudos (K), recorrido visto, CAL (fijar 2048), exclusion de mando y paro al desconectar."""
    master, slave = os.openpty(); tty.setraw(slave)
    sim = subprocess.Popen([str(exe), '-1', '-1', '-1', '2'], stdin=master, stdout=master)   # el ID 2 "se mueve a mano" en CAL
    be = subprocess.Popen([sys.executable, str(ROOT / 'backend' / 'server.py'), '--serial', os.ttyname(slave),
                           '--port', str(PORT + 2)], stdout=subprocess.DEVNULL)
    try:
        await asyncio.sleep(1.0)
        async with aiohttp.ClientSession() as http:
            A, B = await http.ws_connect('ws://localhost:%d/ws' % (PORT + 2)), await http.ws_connect('ws://localhost:%d/ws' % (PORT + 2))
            st = {'A': None, 'B': None}; errs = {'A': [], 'B': []}; alive = {'A': True}
            async def reader(ws, k):
                async for m in ws:
                    d = json.loads(m.data)
                    if d['t'] == 'state': st[k] = d
                    else: errs[k].append(d['msg'])
            async def beat():
                while True:
                    if alive['A']: await A.send_json({'t': 'hb'})
                    await B.send_json({'t': 'hb'}); await asyncio.sleep(0.25)
            tasks = [asyncio.create_task(x) for x in (reader(A, 'A'), reader(B, 'B'), beat())]
            g = lambda: st['A']
            await until(g, lambda s: s['mcu'] and all(s['servos']))
            await A.send_json({'t': 'cal', 'id': 3}); await asyncio.sleep(0.3)
            check('CAL: fijar el cero fuera del modo Calibracion se rechaza', any('Calibración' in e for e in errs['A']), errs['A'])
            await A.send_json({'t': 'set_mode', 'mode': 'CAL'})
            s = await until(g, lambda s: s['mcu']['mode'] == 'CAL' and s['cal'] and s['cal']['you_own'] and s['cal']['raw'][2] is not None and '6' in s['cal']['info'])
            check('CAL: el STM32 confirma el modo y A es quien calibra', s['mcu']['mode'] == 'CAL' and s['cal']['you_own'] and st['B']['cal']['other_owns'])
            check('CAL: llegan los pasos crudos (K)', s['cal']['raw'][2] == 2560 and s['cal']['raw'][0] == 2048, s['cal']['raw'])
            check('CAL: limites de angulo del servo leidos (INFO)', s['cal']['info'].get('1') == {'offset': 0, 'lmin': 0, 'lmax': 4095}, s['cal']['info'])
            await B.send_json({'t': 'cal', 'id': 3}); await B.send_json({'t': 'set_mode', 'mode': 'MANUAL'}); await asyncio.sleep(0.3)
            check('CAL: otra HMI no puede calibrar ni sacar de CAL', len(errs['B']) == 2 and g()['mcu']['mode'] == 'CAL', errs['B'])
            await A.send_json({'t': 'set_mode', 'mode': 'CAL'}); await asyncio.sleep(1.4)   # re-entrar reinicia los recorridos; el ID 2 oscila
            s = g()
            lo, hi = s['cal']['min'][1], s['cal']['max'][1]
            check('CAL: el recorrido visto del ID 2 (movido a mano) crece', lo is not None and lo < 1700 and hi > 2400, (lo, hi))
            check('CAL: el que no se mueve no tiene recorrido', s['cal']['min'][0] == s['cal']['max'][0] == 2048, (s['cal']['min'][0], s['cal']['max'][0]))
            await A.send_json({'t': 'target', 'deg': [10] + [None] * 5}); await asyncio.sleep(0.3)
            check('CAL: la HMI no puede ordenar posiciones', any('autorización' in e for e in errs['A']), errs['A'])
            await A.send_json({'t': 'cal', 'id': 3})
            s = await until(g, lambda s: s['cal'] and '3' in s['cal']['res'])
            r = s['cal']['res']['3']
            check('CAL: CAL,3 deja el servo en 2048 (2560 -> 2048)', r['ok'] and r['before'] == 2560 and r['after'] == 2048 and r['method'] == '128', r)
            s = await until(g, lambda s: s['cal']['raw'][2] == 2048 and s['cal']['min'][2] is not None)
            check('CAL: tras fijar, el servo lee 2048 y su recorrido se reinicia', s['cal']['raw'][2] == 2048 and s['cal']['min'][2] == 2048, (s['cal']['raw'][2], s['cal']['min'][2]))
            await A.send_json({'t': 'cal', 'id': 9}); await asyncio.sleep(0.2)
            check('CAL: ID inexistente rechazado', any('ID' in e for e in errs['A']), errs['A'])
            await A.send_json({'t': 'cal_limits', 'id': 4}); await asyncio.sleep(0.3)
            check('CAL: LIM responde con los limites del servo', g()['cal']['info']['4'] == {'offset': 0, 'lmin': 0, 'lmax': 4095})
            await A.send_json({'t': 'set_mode', 'mode': 'IDLE'})
            s = await until(g, lambda s: s['mcu']['mode'] == 'IDLE')
            check('CAL: salir de CAL retiene la pose (IDLE) y limpia el estado', s['mcu']['mode'] == 'IDLE' and s['cal'] is None)
            await A.send_json({'t': 'set_mode', 'mode': 'CAL'}); await until(g, lambda s: s['mcu']['mode'] == 'CAL')
            alive['A'] = False
            s = await until(g, lambda s: s['mcu']['mode'] == 'STOP', 3)
            check('CAL: si la HMI deja de responder -> PARO (se retiene con torque)', s['mcu']['mode'] == 'STOP', s['mcu'])
            for t in tasks: t.cancel()
    finally:
        be.kill(); sim.kill()

async def emulator_cal():
    be = subprocess.Popen([sys.executable, str(ROOT / 'backend' / 'server.py'), '--emular', '--port', str(PORT + 3)], stdout=subprocess.DEVNULL)
    try:
        await asyncio.sleep(1.0)
        async with aiohttp.ClientSession() as http:
            ws = await http.ws_connect('ws://localhost:%d/ws' % (PORT + 3)); st = {}
            async def reader():
                async for m in ws:
                    d = json.loads(m.data)
                    if d['t'] == 'state': st['s'] = d
            async def beat():
                while True: await ws.send_json({'t': 'hb'}); await asyncio.sleep(0.25)
            tasks = [asyncio.create_task(reader()), asyncio.create_task(beat())]
            g = lambda: st.get('s')
            await until(g, lambda s: s['mcu'] and all(s['servos']))
            await ws.send_json({'t': 'set_mode', 'mode': 'CAL'})
            s = await until(g, lambda s: s['mcu']['mode'] == 'CAL' and s['cal'] and s['cal']['raw'][0] is not None)
            await ws.send_json({'t': 'cal', 'id': 0})
            s = await until(g, lambda s: len(s['cal']['res']) == 6)
            check('--emular CAL: fija los seis ceros', len(s['cal']['res']) == 6 and all(r['ok'] and r['after'] == 2048 for r in s['cal']['res'].values()), s['cal']['res'])
            check('--emular CAL: sigue marcado como EMULADOR', s['link']['emulated'] is True)
            for t in tasks: t.cancel()
    finally:
        be.kill()

exe = build(); firmware_only(exe); asyncio.run(e2e(exe)); asyncio.run(emulator()); asyncio.run(calibration(exe)); asyncio.run(emulator_cal())
print('\n%s' % ('TODO OK' if not fails else '%d FALLOS' % fails)); sys.exit(1 if fails else 0)
