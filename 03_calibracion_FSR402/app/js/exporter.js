/**
 * exporter.js — Exportación (CSV / JSON) e importación de archivos.
 *
 * Formatos CSV:
 *   'intl' : separador ','  decimal '.'   (Python, MATLAB, LibreOffice en inglés)
 *   'es'   : separador ';'  decimal ','   (Excel con configuración regional en español)
 * Todos los archivos se generan en el navegador (Blob) y se descargan; nada
 * sale del computador.
 */
import { FORMAT_ID, FORMAT_VERSION, SERIES_LABEL } from './calibration.js';
import { fsrResistance } from './processing.js';

export const CSV_FORMATS = {
  intl: { sep: ',', dec: '.' },
  es: { sep: ';', dec: ',' },
};

function num(v, d, f) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '';
  const s = d === null ? String(v) : v.toFixed(d);
  return f.dec === '.' ? s : s.replace('.', f.dec);
}
function txt(s, f) {
  s = String(s ?? '');
  return /["\n\r]/.test(s) || s.includes(f.sep) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function localDateTime(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
export function fileStamp() {
  return localDateTime().replace(/[-: ]/g, '').replace(/^(\d{8})(\d{6})$/, '$1_$2');
}
function safeName(s) { return String(s || 'calibracion').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\-]+/g, '_').slice(0, 40); }

export function download(filename, content, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** CSV de puntos de calibración (todas las series, en orden de registro). */
export function calibrationPointsCSV(cal, fmtKey = 'intl') {
  const f = CSV_FORMATS[fmtKey];
  const hw = cal.hardware;
  const head = [
    'numero', 'serie', 'masa_g', 'es_cero', 'incluido',
    'adc_prom', 'adc_min', 'adc_max', 'adc_desv_std',
    'adc_inst_prom', 'adc_inst_desv_std', 'tension_prom_mV', 'r_fsr_estimada_ohm',
    'n_muestras', 'ventana_s', 'estable', 'fecha_hora_local', 'fecha_hora_iso', 'nota',
  ];
  const rows = [head.join(f.sep)];
  for (const p of cal.points) {
    const r = fsrResistance(p.mvMean, hw.vccMv, hw.rFixedOhm);
    rows.push([
      p.number, SERIES_LABEL[p.series], num(p.massG, null, f), p.isZero ? 'si' : 'no', p.included ? 'si' : 'no',
      num(p.adcMean, 2, f), num(p.adcMin, 0, f), num(p.adcMax, 0, f), num(p.adcStd, 3, f),
      num(p.rawMean, 2, f), num(p.rawStd, 3, f), num(p.mvMean, 1, f), Number.isFinite(r) ? num(r, 0, f) : '',
      p.nSamples, num(p.durationSec, 2, f), p.stableAtCapture ? 'si' : 'no',
      localDateTime(p.timestamp), p.timestamp, txt(p.note, f),
    ].join(f.sep));
  }
  return '﻿' + rows.join('\r\n') + '\r\n';
}

/** CSV del registro de adquisición en tiempo real (genera un Blob por partes). */
export function acquisitionCSV(log, hw, fmtKey = 'intl') {
  const f = CSV_FORMATS[fmtKey];
  const parts = ['﻿' + ['t_s', 'fecha_hora_local', 'adc_inst', 'adc_filt', 'tension_mV', 'r_fsr_estimada_ohm', 'masa_estimada_g'].join(f.sep) + '\r\n'];
  let buf = [];
  log.forEach((t, epoch, raw, filt, mv, mass) => {
    const r = fsrResistance(mv, hw.vccMv, hw.rFixedOhm);
    const d = new Date(epoch);
    const ms = String(d.getMilliseconds()).padStart(3, '0');
    buf.push([num(t, 3, f), localDateTime(d.toISOString()) + '.' + ms, raw, filt, mv,
      Number.isFinite(r) ? num(r, 0, f) : '', num(mass, 2, f)].join(f.sep));
    if (buf.length >= 20000) { parts.push(buf.join('\r\n') + '\r\n'); buf = []; }
  });
  if (buf.length) parts.push(buf.join('\r\n') + '\r\n');
  return new Blob(parts, { type: 'text/csv;charset=utf-8' });
}

/** JSON completo de la calibración (recuperable con importCalibrationFile). */
export function calibrationJSON(cal, extra = {}) {
  return JSON.stringify({ ...cal, format: FORMAT_ID, version: FORMAT_VERSION, exported: new Date().toISOString(), ...extra }, null, 2);
}

export function exportPointsCSV(cal, fmtKey) {
  download(`fsr402_puntos_${safeName(cal.name)}_${fileStamp()}.csv`, calibrationPointsCSV(cal, fmtKey), 'text/csv;charset=utf-8');
}
export function exportAcquisitionCSV(log, hw, fmtKey) {
  download(`fsr402_adquisicion_${fileStamp()}.csv`, acquisitionCSV(log, hw, fmtKey));
}
export function exportCalibrationJSON(cal) {
  download(`fsr402_calibracion_${safeName(cal.name)}_${fileStamp()}.json`, calibrationJSON(cal), 'application/json');
}

/** Lee un archivo de texto elegido por el usuario. */
export function readTextFile(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    r.readAsText(file);
  });
}
