/**
 * calibration.js — Modelo y análisis de la calibración experimental del FSR402.
 *
 * PRINCIPIOS
 *  - Los puntos registrados son datos de medición: nunca se modifican ni se
 *    reordenan silenciosamente. Solo el usuario puede editar masa, serie,
 *    inclusión y nota de un punto (las lecturas ADC no son editables).
 *  - La curva se construye por serie (carga / descarga). Los puntos repetidos
 *    de una misma masa dentro de una serie se promedian para formar un NODO
 *    de la curva; la dispersión entre repeticiones se reporta como repetibilidad.
 *  - Estimación: interpolación lineal por tramos entre nodos consecutivos.
 *    NUNCA se extrapola fuera de [ADC mínimo, ADC máximo] calibrados.
 *  - Si la curva no es estrictamente creciente (masa ↑ ⇒ ADC ↑) se marca como
 *    NO VÁLIDA y no se estima ningún peso: se informa qué tramos fallan.
 *  - Las series carga y descarga no se mezclan automáticamente. La curva
 *    "combinada" solo se habilita si el usuario la elige y la histéresis
 *    medida es menor que el umbral configurado.
 *
 * Sin dependencias del DOM (probado en Node: tests/test_core.mjs).
 */

export const FORMAT_ID = 'fsr402-calibracion';
export const FORMAT_VERSION = 1;
export const SERIES = ['carga', 'descarga'];
export const SERIES_LABEL = { carga: 'Carga', descarga: 'Descarga', combinada: 'Combinada' };
export const ADC_FULL_SCALE = 4095;
export const SATURATION_ADC = 4090;

const EDITABLE = ['massG', 'series', 'included', 'note'];

function uid() {
  return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** Calibración vacía con metadatos del montaje. */
export function createCalibration(name = 'Calibración FSR402') {
  const now = new Date().toISOString();
  return {
    format: FORMAT_ID,
    version: FORMAT_VERSION,
    id: 'c' + Date.now().toString(36),
    name,
    created: now,
    modified: now,
    notes: '',
    hardware: {
      sensor: 'FSR402',
      board: 'ESP32-WROOM-32U',
      adcPin: 'GPIO34 (ADC1_CH6)',
      adcBits: 12,
      attenuation: '11 dB',
      divider: '3V3 → FSR402 → nodo → R fija → GND',
      rFixedOhm: 10000,
      vccMv: 3300,
    },
    nextNumber: 1,
    points: [],
  };
}

/**
 * Agrega un punto medido. `m` contiene las estadísticas de la ventana de captura.
 * @returns el punto creado
 */
export function addPoint(cal, m) {
  const massG = Number(m.massG);
  if (!Number.isFinite(massG) || massG < 0) throw new Error('Masa inválida');
  if (!SERIES.includes(m.series)) throw new Error('Serie inválida');
  const p = {
    id: uid(),
    number: cal.nextNumber++,
    massG,
    series: m.series,
    isZero: massG === 0,
    included: true,
    adcMean: m.adcMean, adcMin: m.adcMin, adcMax: m.adcMax, adcStd: m.adcStd,
    rawMean: m.rawMean, rawStd: m.rawStd,
    mvMean: m.mvMean,
    nSamples: m.nSamples,
    durationSec: m.durationSec,
    stableAtCapture: !!m.stableAtCapture,
    timestamp: m.timestamp || new Date().toISOString(),
    note: m.note || '',
  };
  cal.points.push(p);
  touch(cal);
  return p;
}

/** Edita solo campos permitidos. Las lecturas medidas no se pueden editar. */
export function updatePoint(cal, id, patch) {
  const p = cal.points.find(q => q.id === id);
  if (!p) throw new Error('Punto no encontrado');
  for (const k of EDITABLE) {
    if (!(k in patch)) continue;
    if (k === 'massG') {
      const v = Number(patch.massG);
      if (!Number.isFinite(v) || v < 0) throw new Error('Masa inválida');
      p.massG = v; p.isZero = v === 0;
    } else if (k === 'series') {
      if (!SERIES.includes(patch.series)) throw new Error('Serie inválida');
      p.series = patch.series;
    } else if (k === 'included') {
      p.included = !!patch.included;
    } else if (k === 'note') {
      p.note = String(patch.note ?? '');
    }
  }
  touch(cal);
  return p;
}

export function deletePoint(cal, id) {
  const i = cal.points.findIndex(q => q.id === id);
  if (i >= 0) { cal.points.splice(i, 1); touch(cal); }
}

export function clearPoints(cal) {
  cal.points.length = 0;
  cal.nextNumber = 1;
  touch(cal);
}

function touch(cal) { cal.modified = new Date().toISOString(); }

// ============================================================ Construcción de la curva

const massKey = m => Math.round(m * 1e6) / 1e6;

/**
 * Agrupa puntos incluidos por masa → nodos ordenados por masa ascendente.
 */
export function buildNodes(points) {
  const groups = new Map();
  for (const p of points) {
    if (!p.included) continue;
    const k = massKey(p.massG);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const nodes = [];
  for (const [massG, pts] of groups) {
    const adcs = pts.map(p => p.adcMean);
    const n = adcs.length;
    const adc = adcs.reduce((a, b) => a + b, 0) / n;
    const between = n > 1 ? Math.sqrt(adcs.reduce((a, v) => a + (v - adc) ** 2, 0) / (n - 1)) : 0;
    nodes.push({
      massG,
      adc,
      n,
      adcStdBetween: between,
      adcStdWithin: Math.max(...pts.map(p => p.adcStd || 0)),
      mv: pts.reduce((a, p) => a + p.mvMean, 0) / n,
      numbers: pts.map(p => p.number),
      series: [...new Set(pts.map(p => p.series))],
      saturated: pts.some(p => p.adcMax >= SATURATION_ADC),
    });
  }
  nodes.sort((a, b) => a.massG - b.massG);
  return nodes;
}

const fmt = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const nums = ns => ns.map(n => '#' + n).join(', ');

/**
 * Valida una lista de nodos. No modifica nada: solo produce mensajes.
 * @param opts.noiseStdMax  σ máximo aceptable por punto (cuentas)
 */
export function validateNodes(nodes, points, opts = {}) {
  const noiseStdMax = opts.noiseStdMax ?? 8;
  const errors = [], warnings = [], info = [];

  const included = points.filter(p => p.included);
  if (included.length === 0) {
    errors.push('No hay puntos incluidos en esta serie.');
    return { errors, warnings, info };
  }
  if (nodes.length < 2) {
    errors.push('Se requieren al menos 2 masas distintas para formar un tramo de interpolación.');
  }
  if (!nodes.some(n => n.massG === 0)) {
    info.push('Sin cero experimental: la estimación solo es válida a partir de la masa mínima registrada.');
  }
  for (const n of nodes) {
    if (n.n > 1) info.push(`Masa ${fmt(n.massG, 2)} g: ${n.n} registros (${nums(n.numbers)}) promediados en un nodo.`);
  }
  for (const p of included) {
    if (p.adcMax >= SATURATION_ADC) warnings.push(`Punto #${p.number} (${fmt(p.massG, 2)} g) alcanza la saturación del ADC (máx ${p.adcMax}). Considere reducir la resistencia fija.`);
    if (p.adcStd > noiseStdMax) warnings.push(`Punto #${p.number} (${fmt(p.massG, 2)} g) registrado con σ = ${fmt(p.adcStd)} cuentas (> ${noiseStdMax}): lectura inestable durante la captura.`);
  }

  for (let i = 0; i + 1 < nodes.length; i++) {
    const a = nodes[i], b = nodes[i + 1];
    const d = b.adc - a.adc;
    const tag = `${fmt(a.massG, 2)} g → ${fmt(b.massG, 2)} g`;
    if (Math.abs(d) < 0.5) {
      errors.push(`Lecturas repetidas: ${tag} producen el mismo ADC (≈ ${fmt(a.adc)}). Posible zona muerta o saturación del FSR. Puntos ${nums(a.numbers)} y ${nums(b.numbers)}.`);
    } else if (d < 0) {
      errors.push(`No monotónico: ${tag}, el ADC baja de ${fmt(a.adc)} a ${fmt(b.adc)}. Revise los puntos ${nums(a.numbers)} y ${nums(b.numbers)}.`);
    } else {
      const noise = Math.max(3, 2 * Math.max(a.adcStdWithin, b.adcStdWithin, a.adcStdBetween, b.adcStdBetween));
      if (d < noise) warnings.push(`Tramo ${tag}: ΔADC = ${fmt(d)} cuentas, comparable al ruido (≈ ${fmt(noise)}). Interpolación poco fiable en este tramo.`);
    }
  }
  return { errors, warnings, info };
}

/** Curva de una serie: nodos + validación + rangos. */
export function buildCurve(points, label, opts = {}) {
  const nodes = buildNodes(points);
  const v = validateNodes(nodes, points, opts);
  const valid = v.errors.length === 0 && nodes.length >= 2;
  return {
    label,
    nodes,
    valid,
    ...v,
    adcRange: nodes.length ? [Math.min(...nodes.map(n => n.adc)), Math.max(...nodes.map(n => n.adc))] : null,
    massRange: nodes.length ? [nodes[0].massG, nodes[nodes.length - 1].massG] : null,
  };
}

/**
 * Interpolación lineal por tramos. Sin extrapolación.
 * @returns {{status:'ok'|'below'|'above'|'invalid'|'nodata', massG?:number, segment?:number, gPerCount?:number}}
 */
export function interpolate(curve, adc) {
  if (!curve || curve.nodes.length < 2) return { status: 'nodata' };
  if (!curve.valid) return { status: 'invalid' };
  if (!Number.isFinite(adc)) return { status: 'nodata' };
  const ns = curve.nodes; // válida ⇒ ordenada por masa y por ADC
  if (adc < ns[0].adc) return { status: 'below', limit: ns[0].adc };
  if (adc > ns[ns.length - 1].adc) return { status: 'above', limit: ns[ns.length - 1].adc };
  let lo = 0, hi = ns.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ns[mid].adc <= adc) lo = mid; else hi = mid;
  }
  const a = ns[lo], b = ns[hi];
  const gPerCount = (b.massG - a.massG) / (b.adc - a.adc);
  return { status: 'ok', massG: a.massG + (adc - a.adc) * gPerCount, segment: lo, gPerCount };
}

/** Sensibilidad local dm/dADC (g/cuenta) en el nodo i: promedio de los tramos adyacentes. */
export function nodeSensitivity(curve, i) {
  if (!curve || !curve.valid) return NaN;
  const ns = curve.nodes, s = [];
  if (i > 0) s.push((ns[i].massG - ns[i - 1].massG) / (ns[i].adc - ns[i - 1].adc));
  if (i + 1 < ns.length) s.push((ns[i + 1].massG - ns[i].massG) / (ns[i + 1].adc - ns[i].adc));
  return s.length ? s.reduce((a, b) => a + b, 0) / s.length : NaN;
}

// ============================================================ Histéresis y repetibilidad

/**
 * Compara carga vs descarga en las masas comunes.
 * pctSpan = |ADC_descarga − ADC_carga| / (rango ADC de la curva de carga) · 100
 * massErrG = masa que la curva de CARGA asignaría a la lectura de descarga − masa real.
 */
export function hysteresis(curveC, curveD, thresholdPct = 5) {
  const rows = [];
  const mapD = new Map(curveD.nodes.map(n => [massKey(n.massG), n]));
  const span = curveC.adcRange ? curveC.adcRange[1] - curveC.adcRange[0] : 0;
  for (const c of curveC.nodes) {
    const d = mapD.get(massKey(c.massG));
    if (!d) continue;
    const dAdc = d.adc - c.adc;
    const pctSpan = span > 0 ? Math.abs(dAdc) / span * 100 : NaN;
    let massErrG = NaN;
    const r = interpolate(curveC, d.adc);
    if (r.status === 'ok') massErrG = r.massG - c.massG;
    rows.push({ massG: c.massG, adcCarga: c.adc, adcDescarga: d.adc, dAdc, pctSpan, massErrG });
  }
  const evaluable = rows.length >= 2 && span > 0;
  const maxPct = rows.length ? Math.max(...rows.map(r => (Number.isFinite(r.pctSpan) ? r.pctSpan : 0))) : NaN;
  const errs = rows.map(r => Math.abs(r.massErrG)).filter(Number.isFinite);
  const maxAbsG = errs.length ? Math.max(...errs) : NaN;
  return { rows, spanAdc: span, evaluable, maxPct, maxAbsG, thresholdPct, significant: evaluable ? maxPct > thresholdPct : null };
}

/** Repetibilidad: masas con ≥ 2 registros incluidos en la misma serie. */
export function repeatability(cal, curves) {
  const rows = [];
  for (const s of SERIES) {
    const curve = curves[s];
    curve.nodes.forEach((n, i) => {
      if (n.n < 2) return;
      const pts = cal.points.filter(p => p.included && p.series === s && massKey(p.massG) === massKey(n.massG));
      const adcs = pts.map(p => p.adcMean);
      const range = Math.max(...adcs) - Math.min(...adcs);
      const sens = nodeSensitivity(curve, i);
      rows.push({
        series: s, massG: n.massG, n: n.n, numbers: n.numbers,
        adcMean: n.adc, adcStd: n.adcStdBetween, range,
        cvPct: n.adc > 0 ? n.adcStdBetween / n.adc * 100 : NaN,
        stdG: Number.isFinite(sens) ? Math.abs(sens) * n.adcStdBetween : NaN,
      });
    });
  }
  return rows;
}

/**
 * Análisis completo de la calibración.
 * @param settings {estimationSeries:'carga'|'descarga'|'combinada', hystThresholdPct, noiseStdMax}
 */
export function analyze(cal, settings = {}) {
  const opts = { noiseStdMax: settings.noiseStdMax ?? 8 };
  const curves = {};
  for (const s of SERIES) curves[s] = buildCurve(cal.points.filter(p => p.series === s), SERIES_LABEL[s], opts);

  const hyst = hysteresis(curves.carga, curves.descarga, settings.hystThresholdPct ?? 5);

  const combinada = buildCurve(cal.points, SERIES_LABEL.combinada, opts);
  let allowed = false, reason = '';
  if (!curves.carga.valid || !curves.descarga.valid) reason = 'Requiere curvas de carga y descarga válidas.';
  else if (!hyst.evaluable) reason = 'Requiere al menos 2 masas comunes a carga y descarga.';
  else if (hyst.significant) reason = `Histéresis máxima ${hyst.maxPct.toFixed(1).replace(".", ",")} % > umbral ${String(hyst.thresholdPct).replace(".", ",")} %: las series no se combinan.`;
  else if (!combinada.valid) reason = 'La curva combinada no es monotónica.';
  else allowed = true;
  combinada.allowed = allowed;
  combinada.reason = reason;
  curves.combinada = combinada;

  const sel = settings.estimationSeries || 'carga';
  let active = curves[sel] || curves.carga;
  let activeReason = '';
  if (sel === 'combinada' && !allowed) { activeReason = reason; }
  else if (!active.valid) activeReason = active.errors[0] || 'Curva no válida.';

  return {
    curves,
    hysteresis: hyst,
    repeatability: repeatability(cal, curves),
    activeKey: sel,
    active: (sel === 'combinada' && !allowed) ? null : (active.valid ? active : null),
    activeReason,
  };
}

// ============================================================ Importación

/** Valida y normaliza una calibración importada (JSON). Lanza Error con mensaje claro. */
export function normalizeImported(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('El archivo no contiene un objeto JSON.');
  if (obj.format !== FORMAT_ID) throw new Error(`Formato desconocido (se esperaba "${FORMAT_ID}").`);
  if (!(obj.version <= FORMAT_VERSION)) throw new Error(`Versión ${obj.version} no soportada.`);
  if (!Array.isArray(obj.points)) throw new Error('Falta la lista de puntos.');
  const base = createCalibration(String(obj.name || 'Calibración importada'));
  const cal = {
    ...base,
    id: String(obj.id || base.id),
    created: String(obj.created || base.created),
    modified: String(obj.modified || base.modified),
    notes: String(obj.notes || ''),
    hardware: { ...base.hardware, ...(obj.hardware || {}) },
    points: [],
  };
  const num = (v, name, i) => {
    const x = Number(v);
    if (!Number.isFinite(x)) throw new Error(`Punto ${i + 1}: campo "${name}" no numérico.`);
    return x;
  };
  let maxNumber = 0;
  obj.points.forEach((p, i) => {
    if (!SERIES.includes(p.series)) throw new Error(`Punto ${i + 1}: serie "${p.series}" inválida.`);
    const q = {
      id: String(p.id || uid()),
      number: Math.trunc(num(p.number, 'number', i)),
      massG: num(p.massG, 'massG', i),
      series: p.series,
      isZero: Number(p.massG) === 0,
      included: p.included !== false,
      adcMean: num(p.adcMean, 'adcMean', i),
      adcMin: num(p.adcMin, 'adcMin', i),
      adcMax: num(p.adcMax, 'adcMax', i),
      adcStd: num(p.adcStd, 'adcStd', i),
      rawMean: Number.isFinite(Number(p.rawMean)) ? Number(p.rawMean) : NaN,
      rawStd: Number.isFinite(Number(p.rawStd)) ? Number(p.rawStd) : NaN,
      mvMean: num(p.mvMean, 'mvMean', i),
      nSamples: Math.trunc(Number(p.nSamples) || 0),
      durationSec: Number(p.durationSec) || 0,
      stableAtCapture: !!p.stableAtCapture,
      timestamp: String(p.timestamp || ''),
      note: String(p.note || ''),
    };
    if (q.massG < 0) throw new Error(`Punto ${i + 1}: masa negativa.`);
    maxNumber = Math.max(maxNumber, q.number);
    cal.points.push(q);
  });
  cal.nextNumber = Math.max(Number(obj.nextNumber) || 1, maxNumber + 1);
  return cal;
}
