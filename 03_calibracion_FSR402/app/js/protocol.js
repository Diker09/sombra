/**
 * protocol.js — Definición y validación del protocolo serial FSR402-DAQ.
 *
 * Debe coincidir EXACTAMENTE con firmware/fsr402_daq/fsr402_daq.ino
 * (ver docs/PROTOCOLO.md):
 *
 *   Línea de datos : "<adc_inst>,<adc_filt>,<mV>"   ej. "1842,1839,1485"
 *   Línea de info  : comienza con '#'               ej. "# FSR402-DAQ v1.0.0 ..."
 *   Terminador     : '\n' (se tolera '\r\n')
 *
 * Este módulo no depende del DOM: se prueba en Node (tests/test_core.mjs).
 */

export const PROTOCOL = Object.freeze({
  baudRate: 115200,
  fieldCount: 3,
  fields: ['adc_inst', 'adc_filt', 'mv'],
  adcMin: 0,
  adcMax: 4095,
  // El ESP32 nunca debería reportar más de ~3300 mV (alimentación 3.3 V);
  // se deja margen para la tolerancia del regulador y la corrección eFuse.
  mvMin: 0,
  mvMax: 3600,
  nominalRateHz: 20,
  maxLineLength: 64,
  infoPrefix: '#',
});

const INT_RE = /^\d{1,5}$/;

/**
 * Analiza una línea recibida.
 * @param {string} line  Línea sin terminador.
 * @returns {{kind:'data', raw:number, filt:number, mv:number}
 *         | {kind:'info', text:string}
 *         | {kind:'empty'}
 *         | {kind:'error', reason:string, line:string}}
 */
export function parseLine(line) {
  if (typeof line !== 'string') return { kind: 'error', reason: 'tipo', line: String(line) };
  const s = line.trim();
  if (s.length === 0) return { kind: 'empty' };
  if (s[0] === PROTOCOL.infoPrefix) return { kind: 'info', text: s.slice(1, 200).trim() };
  if (s.length > PROTOCOL.maxLineLength) return { kind: 'error', reason: 'longitud', line: s.slice(0, 64) };

  const parts = s.split(',');
  if (parts.length !== PROTOCOL.fieldCount) return { kind: 'error', reason: 'campos', line: s };

  for (const p of parts) {
    if (!INT_RE.test(p)) return { kind: 'error', reason: 'formato', line: s };
  }
  const raw = Number(parts[0]);
  const filt = Number(parts[1]);
  const mv = Number(parts[2]);

  if (raw < PROTOCOL.adcMin || raw > PROTOCOL.adcMax) return { kind: 'error', reason: 'rango_adc', line: s };
  if (filt < PROTOCOL.adcMin || filt > PROTOCOL.adcMax) return { kind: 'error', reason: 'rango_adc', line: s };
  if (mv < PROTOCOL.mvMin || mv > PROTOCOL.mvMax) return { kind: 'error', reason: 'rango_mv', line: s };

  return { kind: 'data', raw, filt, mv };
}

/**
 * Separa un flujo de texto en líneas completas. Conserva el resto
 * incompleto para el siguiente fragmento. Descarta basura excesiva
 * (p. ej. ruido de arranque del bootloader sin saltos de línea).
 */
export class LineSplitter {
  constructor(maxPending = 512) {
    this.pending = '';
    this.maxPending = maxPending;
    this.overflows = 0;
  }
  /** @param {string} chunk @returns {string[]} */
  push(chunk) {
    this.pending += chunk;
    const out = this.pending.split('\n');
    this.pending = out.pop();
    if (this.pending.length > this.maxPending) {
      this.pending = '';
      this.overflows++;
    }
    return out;
  }
  reset() { this.pending = ''; }
}
