"""Tramas PC <-> STM32:  $CAMPO,CAMPO,...*HH\\n   (HH = XOR en hex de los bytes entre '$' y '*').
Especificacion completa en PROTOCOLO.md."""

ERR_TEXT = {
    'HOLD': 'Sin tramas de la PC: el STM32 congeló el brazo (retención)',
    'WD': 'Sin tramas de la PC durante 2 s: PARADA SEGURA',
    'MHOLD': 'Sin tramas del maestro: retención',
    'MWD': 'Sin tramas del maestro durante 2 s: PARADA SEGURA',
    'TEMP': 'Sobretemperatura (>70 °C): torque liberado en el servo',
    'RANGE': 'Posición fuera del recorrido físico: ese servo no se mueve. ¿Falta calibrar el cero? (README 2.4)',
    'NOAUTH': 'Orden rechazada por el STM32 (modo/habilitación)',
    'CKS': 'Checksum inválido', 'FMT': 'Trama mal formada', 'LEN': 'Trama demasiado larga',
    'CMD': 'Comando desconocido', 'ARG': 'Argumento inválido',
}


def checksum(body):
    x = 0
    for b in body.encode('ascii'):
        x ^= b
    return '%02X' % x


def encode(*fields):
    body = ','.join(str(f) for f in fields)
    return ('$%s*%s\n' % (body, checksum(body))).encode('ascii')


def decode(line):
    line = line.strip()
    if len(line) < 4 or line[0] != '$' or line[-3] != '*':
        raise ValueError('formato')
    body = line[1:-3]
    if checksum(body) != line[-2:].upper():
        raise ValueError('checksum')
    return body.split(',')


def int_or_none(s):
    return None if s == '-' else int(s)


def err_text(f):
    if f[0] == 'RANGE' and len(f) > 2:
        return ERR_TEXT['RANGE'] + ' (ID %s lee %.1f°)' % (f[1], int(f[2]) / 10)
    return ERR_TEXT.get(f[0], f[0]) + (' (ID %s)' % f[1] if f[0] == 'TEMP' and len(f) > 1
                                       else ' (%s)' % ','.join(f[1:]) if len(f) > 1 else '')
