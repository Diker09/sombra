/**
 * capture.js — Captura de un punto de calibración.
 *
 * Flujo:
 *   1. (opcional) 'waiting'  : espera a que el monitor de estabilidad reporte "estable"
 *                              durante `holdSec` segundos consecutivos (o hasta timeout).
 *   2. 'capturing'           : acumula las muestras recibidas durante `windowSec` segundos.
 *   3. 'done'                : entrega estadísticas → se crea el punto.
 *
 * Se promedia la lectura FILTRADA (eje X de la curva); también se guardan las
 * estadísticas de la lectura instantánea y de la tensión.
 * Sin dependencias del DOM.
 */
import { stats } from './processing.js';

export class CaptureSession {
  /**
   * @param {object} o
   * @param {number} o.massG
   * @param {'carga'|'descarga'} o.series
   * @param {number} o.windowSec
   * @param {boolean} o.waitStable
   * @param {number} [o.holdSec=1]      tiempo estable continuo exigido antes de capturar
   * @param {number} [o.timeoutSec=60]  tiempo máximo de espera de estabilidad
   * @param {number} [o.rangeMax]       rango máximo aceptado durante la captura
   */
  constructor(o) {
    this.massG = o.massG;
    this.series = o.series;
    this.windowSec = Math.max(0.5, o.windowSec);
    this.waitStable = !!o.waitStable;
    this.holdSec = o.holdSec ?? 1;
    this.timeoutSec = o.timeoutSec ?? 60;
    this.rangeMax = o.rangeMax ?? Infinity;
    this.state = this.waitStable ? 'waiting' : 'capturing';
    this.tStart = null;        // inicio de la fase actual (s)
    this.stableSince = null;
    this.raw = []; this.filt = []; this.mv = [];
    this.result = null;
    this.error = null;
  }

  /**
   * Alimenta una muestra.
   * @param {number} t  tiempo en s
   * @param {{raw,filt,mv}} s
   * @param {string} stabState  estado del monitor de estabilidad
   */
  feed(t, s, stabState) {
    if (this.state === 'done' || this.state === 'error') return;
    if (this.tStart === null) this.tStart = t;

    if (this.state === 'waiting') {
      if (stabState === 'estable') {
        if (this.stableSince === null) this.stableSince = t;
        if (t - this.stableSince >= this.holdSec) { this.state = 'capturing'; this.tStart = t; }
      } else {
        this.stableSince = null;
      }
      if (this.state === 'waiting' && t - this.tStart > this.timeoutSec) {
        this.state = 'error';
        this.error = `La lectura no se estabilizó en ${this.timeoutSec} s. Revise el montaje o ajuste el criterio de estabilidad.`;
      }
      return;
    }

    // capturing
    this.raw.push(s.raw); this.filt.push(s.filt); this.mv.push(s.mv);
    if (t - this.tStart >= this.windowSec) this._finish(t);
  }

  progress(t) {
    if (this.state === 'waiting') return { phase: 'waiting', frac: this.tStart === null ? 0 : Math.min(1, (t - this.tStart) / this.timeoutSec) };
    if (this.state === 'capturing') return { phase: 'capturing', frac: this.tStart === null ? 0 : Math.min(1, (t - this.tStart) / this.windowSec), n: this.filt.length };
    return { phase: this.state, frac: 1 };
  }

  abort(reason) { if (this.state !== 'done') { this.state = 'error'; this.error = reason; } }

  _finish(t) {
    if (this.filt.length < 5) {
      this.state = 'error';
      this.error = 'Muy pocas muestras en la ventana de captura (¿flujo de datos interrumpido?).';
      return;
    }
    const f = stats(this.filt), r = stats(this.raw), v = stats(this.mv);
    this.result = {
      massG: this.massG,
      series: this.series,
      adcMean: f.mean, adcMin: f.min, adcMax: f.max, adcStd: f.std,
      rawMean: r.mean, rawStd: r.std,
      mvMean: v.mean,
      nSamples: f.n,
      durationSec: t - this.tStart,
      stableAtCapture: (f.max - f.min) <= this.rangeMax,
      timestamp: new Date().toISOString(),
    };
    this.state = 'done';
  }
}
