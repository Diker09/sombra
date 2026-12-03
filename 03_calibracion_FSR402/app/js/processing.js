/**
 * processing.js — Procesamiento y filtrado de datos en el computador.
 *
 *  - SampleRing        : buffer circular de tamaño fijo (gráfica en tiempo real).
 *  - AcquisitionLog    : registro por bloques de la sesión (exportación CSV).
 *  - StabilityMonitor  : criterio de estabilidad sobre una ventana móvil.
 *  - RateMeter         : frecuencia real de llegada de muestras.
 *  - stats / fsrResistance : utilidades numéricas.
 *
 * Sin dependencias del DOM (probado en Node).
 */

/** Estadística descriptiva de un arreglo numérico. std = desviación estándar muestral (n−1). */
export function stats(values) {
  const n = values.length;
  if (n === 0) return { n: 0, mean: NaN, std: NaN, min: NaN, max: NaN };
  let sum = 0, min = Infinity, max = -Infinity;
  for (const v of values) { sum += v; if (v < min) min = v; if (v > max) max = v; }
  const mean = sum / n;
  let ss = 0;
  for (const v of values) ss += (v - mean) * (v - mean);
  const std = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
  return { n, mean, std, min, max };
}

/**
 * Resistencia estimada del FSR a partir de la tensión del nodo.
 * Divisor: Vcc —[R_fsr]— nodo —[R_fixed]— GND  →  R_fsr = R_fixed·(Vcc − V)/V
 * Devuelve Infinity si V≈0 (sensor sin carga / circuito abierto) y null si V ≥ Vcc.
 */
export function fsrResistance(mv, vccMv, rFixedOhm) {
  if (!(mv > 0)) return Infinity;
  if (mv >= vccMv) return null;
  return rFixedOhm * (vccMv - mv) / mv;
}

/** Buffer circular columnar: t (s), raw, filt, mv. */
export class SampleRing {
  constructor(capacity = 16384) {
    this.capacity = capacity;
    this.t = new Float64Array(capacity);
    this.raw = new Float32Array(capacity);
    this.filt = new Float32Array(capacity);
    this.mv = new Float32Array(capacity);
    this.start = 0;
    this.length = 0;
    this.version = 0; // cambia en cada escritura (para redibujar solo si hace falta)
  }
  push(t, raw, filt, mv) {
    const i = (this.start + this.length) % this.capacity;
    this.t[i] = t; this.raw[i] = raw; this.filt[i] = filt; this.mv[i] = mv;
    if (this.length < this.capacity) this.length++;
    else this.start = (this.start + 1) % this.capacity;
    this.version++;
  }
  /** Índice físico del i-ésimo elemento lógico (0 = más antiguo). */
  idx(i) { return (this.start + i) % this.capacity; }
  lastT() { return this.length ? this.t[this.idx(this.length - 1)] : 0; }
  /** Primer índice lógico con t ≥ t0 (búsqueda binaria; t es monótono). */
  lowerBound(t0) {
    let lo = 0, hi = this.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.t[this.idx(mid)] < t0) lo = mid + 1; else hi = mid;
    }
    return lo;
  }
  clear() { this.start = 0; this.length = 0; this.version++; }
}

/**
 * Registro de adquisición por bloques (evita copiar arreglos grandes).
 * Columnas: t_s (desde el inicio del registro), epoch_ms, raw, filt, mv, masa_g (NaN si no válida).
 */
export class AcquisitionLog {
  constructor(maxRows = 1_000_000, blockSize = 16384) {
    this.maxRows = maxRows;
    this.blockSize = blockSize;
    this.clear();
  }
  clear() {
    this.blocks = [];
    this.rows = 0;
    this.full = false;
    this.t0 = null;
  }
  _newBlock() {
    const b = this.blockSize;
    const blk = {
      t: new Float64Array(b), epoch: new Float64Array(b),
      raw: new Uint16Array(b), filt: new Uint16Array(b), mv: new Uint16Array(b),
      mass: new Float32Array(b),
    };
    this.blocks.push(blk);
    return blk;
  }
  /** @returns {boolean} false si se alcanzó el límite. */
  push(tPerf, epochMs, raw, filt, mv, mass) {
    if (this.rows >= this.maxRows) { this.full = true; return false; }
    if (this.t0 === null) this.t0 = tPerf;
    const off = this.rows % this.blockSize;
    const blk = off === 0 ? this._newBlock() : this.blocks[this.blocks.length - 1];
    blk.t[off] = (tPerf - this.t0) / 1000;
    blk.epoch[off] = epochMs;
    blk.raw[off] = raw; blk.filt[off] = filt; blk.mv[off] = mv;
    blk.mass[off] = Number.isFinite(mass) ? mass : NaN;
    this.rows++;
    return true;
  }
  /** Itera filas: cb(t, epoch, raw, filt, mv, mass). */
  forEach(cb) {
    let left = this.rows;
    for (const blk of this.blocks) {
      const n = Math.min(left, this.blockSize);
      for (let i = 0; i < n; i++) cb(blk.t[i], blk.epoch[i], blk.raw[i], blk.filt[i], blk.mv[i], blk.mass[i]);
      left -= n;
    }
  }
  durationSec() {
    if (!this.rows) return 0;
    const last = this.blocks[this.blocks.length - 1];
    return last.t[(this.rows - 1) % this.blockSize];
  }
}

/**
 * Criterio de estabilidad sobre la lectura FILTRADA.
 * Estable ⇔ ventana completa  ∧  σ ≤ stdMax  ∧  (max − min) ≤ rangeMax.
 * También reporta la deriva (pendiente por regresión lineal, cuentas/s).
 */
export class StabilityMonitor {
  constructor({ windowSec = 2, stdMax = 8, rangeMax = 30 } = {}) {
    this.configure({ windowSec, stdMax, rangeMax });
    this.samples = []; // {t, v}
  }
  configure({ windowSec, stdMax, rangeMax }) {
    if (windowSec !== undefined) this.windowSec = Math.max(0.5, Number(windowSec));
    if (stdMax !== undefined) this.stdMax = Math.max(0, Number(stdMax));
    if (rangeMax !== undefined) this.rangeMax = Math.max(0, Number(rangeMax));
  }
  reset() { this.samples.length = 0; }
  push(t, v) {
    this.samples.push({ t, v });
    const tMin = t - this.windowSec;
    let k = 0;
    while (k < this.samples.length && this.samples[k].t < tMin) k++;
    if (k) this.samples.splice(0, k);
  }
  /** @returns {{state:'insuficiente'|'estable'|'variando', n, std, range, slope, coverage}} */
  evaluate() {
    const s = this.samples;
    const n = s.length;
    if (n < 3) return { state: 'insuficiente', n, std: NaN, range: NaN, slope: NaN, coverage: 0 };
    const span = s[n - 1].t - s[0].t;
    const coverage = Math.min(1, span / (this.windowSec * 0.9));
    const vals = s.map(p => p.v);
    const st = stats(vals);
    // Pendiente por mínimos cuadrados
    let mt = 0; for (const p of s) mt += p.t; mt /= n;
    let num = 0, den = 0;
    for (const p of s) { num += (p.t - mt) * (p.v - st.mean); den += (p.t - mt) ** 2; }
    const slope = den > 0 ? num / den : 0;
    const range = st.max - st.min;
    let state = 'variando';
    if (coverage < 1) state = 'insuficiente';
    else if (st.std <= this.stdMax && range <= this.rangeMax) state = 'estable';
    return { state, n, std: st.std, range, slope, coverage, mean: st.mean };
  }
}

/** Frecuencia de llegada (Hz) con ventana deslizante de 2 s. */
export class RateMeter {
  constructor(windowMs = 2000) { this.windowMs = windowMs; this.times = []; }
  tick(tMs, count = 1) { for (let i = 0; i < count; i++) this.times.push(tMs); this._trim(tMs); }
  _trim(now) { const lim = now - this.windowMs; let k = 0; while (k < this.times.length && this.times[k] < lim) k++; if (k) this.times.splice(0, k); }
  rate(now) { this._trim(now); return this.times.length / (this.windowMs / 1000); }
  reset() { this.times.length = 0; }
}
