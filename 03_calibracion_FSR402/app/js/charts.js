/**
 * charts.js — Gráficas en <canvas> sin bibliotecas externas.
 *
 *  TimeChart        : señal ADC vs tiempo (instantánea + filtrada).
 *                     Lee directamente del SampleRing (sin copiar datos) y
 *                     diezma por columna de píxel (mín/máx) cuando hay más
 *                     muestras que píxeles: el costo de dibujo es O(ancho),
 *                     no O(muestras), y no degrada en sesiones largas.
 *  CalibrationChart : masa (g) vs ADC filtrado, series carga/descarga,
 *                     barras ±σ, curva por tramos y cursor de lectura actual.
 *
 * El redibujo lo coordina main.js con requestAnimationFrame (solo si cambió algo).
 */

// ------------------------------------------------------------------ utilidades
const MONO = '"Cascadia Mono", "JetBrains Mono", Consolas, "SF Mono", Menlo, monospace';
const UI = '"Segoe UI", "Inter", system-ui, -apple-system, sans-serif';
function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function niceStep(span, target) {
  const raw = span / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const r = raw / mag;
  return (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
}
function ticks(min, max, target) {
  if (!(max > min)) return [min];
  const step = niceStep(max - min, target);
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
function fmtTick(v, span) {
  if (span >= 50 || Number.isInteger(v)) return String(Math.round(v));
  return v.toFixed(span >= 5 ? 1 : 2);
}

/** Ajusta el tamaño del canvas a su caja CSS y al devicePixelRatio. */
class CanvasBase {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0;
    this.dirty = true;
    this.ro = new ResizeObserver(() => { this.resize(); this.dirty = true; this.draw?.(); });
    this.ro.observe(canvas);
    this.resize();
    this.refreshColors();
  }
  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.w = Math.max(10, Math.floor(r.width));
    this.h = Math.max(10, Math.floor(r.height));
    const W = Math.floor(this.w * dpr), H = Math.floor(this.h * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  refreshColors() {
    this.c = {
      bg: cssVar('--plot-bg', '#0c1014'),
      grid: cssVar('--plot-grid', '#1d252e'),
      axis: cssVar('--plot-axis', '#3a4652'),
      text: cssVar('--text-dim', '#8593a3'),
      textHi: cssVar('--text', '#d7dee6'),
      raw: cssVar('--trace-raw', '#5d7286'),
      filt: cssVar('--trace-filt', '#3ad6b8'),
      carga: cssVar('--series-carga', '#4fa3f7'),
      descarga: cssVar('--series-descarga', '#f2994a'),
      combinada: cssVar('--series-comb', '#c792ea'),
      live: cssVar('--live', '#e3d26f'),
      warn: cssVar('--warn', '#e3b341'),
    };
  }
  frame(m, xLabel, yLabel, xr, yr, xTicks, yTicks, xFmt, yFmt) {
    const { ctx, c } = this;
    ctx.fillStyle = c.bg; ctx.fillRect(0, 0, this.w, this.h);
    const L = m.l, T = m.t, R = this.w - m.r, B = this.h - m.b;
    ctx.font = `11px ${MONO}`;
    ctx.lineWidth = 1;
    ctx.strokeStyle = c.grid; ctx.fillStyle = c.text;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const v of yTicks) {
      const y = Math.round(T + (1 - (v - yr[0]) / (yr[1] - yr[0])) * (B - T)) + 0.5;
      ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke();
      ctx.fillText(yFmt(v), L - 6, y);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of xTicks) {
      const x = Math.round(L + (v - xr[0]) / (xr[1] - xr[0]) * (R - L)) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, T); ctx.lineTo(x, B); ctx.stroke();
      ctx.fillText(xFmt(v), x, B + 5);
    }
    ctx.strokeStyle = c.axis; ctx.strokeRect(L + 0.5, T + 0.5, R - L, B - T);
    ctx.fillStyle = c.text;
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText(xLabel, R, this.h - 2);
    ctx.save(); ctx.translate(11, T); ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(yLabel, 0, 0); ctx.restore();
    return { L, T, R, B };
  }
}

// ------------------------------------------------------------------ TimeChart
export class TimeChart extends CanvasBase {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('./processing.js').SampleRing} ring
   */
  constructor(canvas, ring, opts = {}) {
    super(canvas);
    this.ring = ring;
    this.windowSec = opts.windowSec ?? 30;
    this.yMode = opts.yMode ?? 'auto';
    this.showRaw = opts.showRaw ?? true;
    this.showFilt = opts.showFilt ?? true;
    this.paused = false;
    this.lastVersion = -1;
    this.draw();
  }
  set(opts) { Object.assign(this, opts); this.dirty = true; }
  needsDraw() { return this.dirty || this.ring.version !== this.lastVersion; }

  draw() {
    const ring = this.ring;
    this.lastVersion = ring.version;
    this.dirty = false;
    const m = { l: 52, r: 12, t: 12, b: 34 };
    // Mientras la sesión dura menos que la ventana, el eje va de 0 a la ventana.
    const tLast = ring.length ? ring.lastT() : 0;
    const tA = Math.max(0, tLast - this.windowSec);
    const tEnd = tA + this.windowSec;
    const i0 = ring.lowerBound(tA - 0.2);

    // Escala vertical
    let lo = 0, hi = 4095;
    if (this.yMode === 'auto' && ring.length - i0 > 0) {
      lo = Infinity; hi = -Infinity;
      for (let i = i0; i < ring.length; i++) {
        const k = ring.idx(i);
        if (this.showFilt) { const v = ring.filt[k]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (this.showRaw) { const v = ring.raw[k]; if (v < lo) lo = v; if (v > hi) hi = v; }
      }
      if (!isFinite(lo)) { lo = 0; hi = 4095; }
      const span = Math.max(40, hi - lo);
      const mid = (hi + lo) / 2;
      lo = Math.max(0, mid - span * 0.6); hi = Math.min(4095, mid + span * 0.6);
      if (hi - lo < 40) { hi = Math.min(4095, lo + 40); lo = Math.max(0, hi - 40); }
    }
    const xr = [tA, tEnd], yr = [lo, hi];
    const box = this.frame(m, 't (s)', 'ADC (cuentas)', xr, yr,
      ticks(tA, tEnd, Math.max(3, Math.floor(this.w / 90))).filter(v => v >= tA),
      ticks(lo, hi, Math.max(3, Math.floor(this.h / 40))),
      v => fmtTick(v, this.windowSec), v => String(Math.round(v)));

    const { ctx } = this;
    ctx.save();
    ctx.beginPath(); ctx.rect(box.L + 1, box.T + 1, box.R - box.L - 1, box.B - box.T - 1); ctx.clip();
    const X = t => box.L + (t - tA) / (tEnd - tA) * (box.R - box.L);
    const Y = v => box.T + (1 - (v - lo) / (hi - lo)) * (box.B - box.T);
    if (this.showRaw) this._trace(ring.raw, i0, X, Y, this.c.raw, 1);
    if (this.showFilt) this._trace(ring.filt, i0, X, Y, this.c.filt, 1.8);
    ctx.restore();

    // Último valor
    if (ring.length) {
      const k = ring.idx(ring.length - 1);
      ctx.fillStyle = this.c.filt;
      ctx.beginPath(); ctx.arc(X(ring.t[k]), Y(ring.filt[k]), 3, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = this.c.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `12px ${UI}`;
      ctx.fillText('Sin datos — conecte el ESP32 e inicie la adquisición', (box.L + box.R) / 2, (box.T + box.B) / 2);
    }
    if (this.paused) {
      ctx.fillStyle = this.c.warn; ctx.font = `600 11px ${MONO}`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText('❚❚ ADQUISICIÓN EN PAUSA', box.L + 8, box.T + 6);
    }
  }

  _trace(arr, i0, X, Y, color, width) {
    const ring = this.ring, ctx = this.ctx;
    const n = ring.length;
    if (n - i0 < 1) return;
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round';
    ctx.beginPath();
    let col = null, cMin = 0, cMax = 0, cLast = 0, prevT = null, started = false;
    const flush = () => {
      if (col === null) return;
      const yMin = Y(cMin), yMax = Y(cMax);
      if (!started) { ctx.moveTo(col, Y(cLast)); started = true; }
      ctx.lineTo(col, yMax); ctx.lineTo(col, yMin); ctx.lineTo(col, Y(cLast));
    };
    for (let i = i0; i < n; i++) {
      const k = ring.idx(i);
      const t = ring.t[k], v = arr[k];
      // Hueco > 1 s (pausa / reconexión): corta la línea
      if (prevT !== null && t - prevT > 1.0) { flush(); col = null; started = false; ctx.stroke(); ctx.beginPath(); }
      prevT = t;
      const px = Math.round(X(t));
      if (px !== col) {
        flush();
        col = px; cMin = v; cMax = v; cLast = v;
      } else {
        if (v < cMin) cMin = v; if (v > cMax) cMax = v; cLast = v;
      }
    }
    flush();
    ctx.stroke();
  }
}

// ------------------------------------------------------------------ CalibrationChart
export class CalibrationChart extends CanvasBase {
  constructor(canvas) {
    super(canvas);
    this.points = [];
    this.analysis = null;
    this.live = null;          // {adc, massG|null}
    this.fullScale = false;
    this.hover = null;
    this._hit = [];
    canvas.addEventListener('mousemove', e => this._onMove(e));
    canvas.addEventListener('mouseleave', () => { this.hover = null; this.dirty = true; });
  }
  setData(points, analysis) { this.points = points; this.analysis = analysis; this.dirty = true; }
  setLive(live) {
    const a = this.live, b = live;
    if (!a || !b || a.adc !== b.adc || a.massG !== b.massG) { this.live = live; this.dirty = true; }
  }
  needsDraw() { return this.dirty; }

  _onMove(e) {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 100;
    for (const h of this._hit) { const d = (h.x - x) ** 2 + (h.y - y) ** 2; if (d < bd) { bd = d; best = h.p; } }
    if (best !== this.hover) { this.hover = best; this.dirty = true; }
  }

  draw() {
    this.dirty = false;
    const pts = this.points;
    const m = { l: 58, r: 14, t: 14, b: 34 };
    let xMax = 4095;
    let yMax = 100;
    if (pts.length) {
      yMax = Math.max(10, ...pts.map(p => p.massG)) * 1.12;
      if (!this.fullScale) xMax = Math.min(4095, Math.max(200, ...pts.map(p => p.adcMax), this.live?.adc ?? 0) * 1.08);
    }
    const xr = [0, xMax], yr = [0, yMax];
    const box = this.frame(m, 'ADC filtrado (cuentas)', 'Masa (g)', xr, yr,
      ticks(0, xMax, Math.max(3, Math.floor(this.w / 80))), ticks(0, yMax, Math.max(3, Math.floor(this.h / 40))),
      v => String(Math.round(v)), v => fmtTick(v, yMax));
    const { ctx, c } = this;
    const X = v => box.L + (v - xr[0]) / (xr[1] - xr[0]) * (box.R - box.L);
    const Y = v => box.T + (1 - (v - yr[0]) / (yr[1] - yr[0])) * (box.B - box.T);

    ctx.save();
    ctx.beginPath(); ctx.rect(box.L, box.T, box.R - box.L, box.B - box.T); ctx.clip();

    // Curvas por tramos (línea continua si válida, punteada si no)
    const an = this.analysis;
    if (an) {
      const keys = ['carga', 'descarga'];
      if (an.activeKey === 'combinada' && an.curves.combinada.allowed) keys.push('combinada');
      for (const k of keys) {
        const cv = an.curves[k];
        if (cv.nodes.length < 2) continue;
        ctx.strokeStyle = c[k]; ctx.lineWidth = k === an.activeKey && an.active ? 2.2 : 1.3;
        ctx.setLineDash(cv.valid ? (k === 'combinada' ? [8, 4] : []) : [3, 4]);
        ctx.globalAlpha = cv.valid ? 0.95 : 0.6;
        ctx.beginPath();
        cv.nodes.forEach((n, i) => (i ? ctx.lineTo(X(n.adc), Y(n.massG)) : ctx.moveTo(X(n.adc), Y(n.massG))));
        ctx.stroke();
      }
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }

    // Cursor de lectura actual
    if (this.live && Number.isFinite(this.live.adc)) {
      const lx = X(this.live.adc);
      ctx.strokeStyle = c.live; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(lx, box.T); ctx.lineTo(lx, box.B); ctx.stroke();
      if (Number.isFinite(this.live.massG)) {
        const ly = Y(this.live.massG);
        ctx.beginPath(); ctx.moveTo(box.L, ly); ctx.lineTo(lx, ly); ctx.stroke();
        ctx.setLineDash([]); ctx.fillStyle = c.live;
        ctx.beginPath(); ctx.arc(lx, ly, 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.setLineDash([]);
    }

    // Puntos experimentales con barras ±σ
    this._hit = [];
    for (const p of pts) {
      const x = X(p.adcMean), y = Y(p.massG);
      const col = p.included ? c[p.series] : c.text;
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1.2;
      const ex = Math.max(0, X(p.adcMean + p.adcStd) - x);
      if (ex > 1) { ctx.beginPath(); ctx.moveTo(x - ex, y); ctx.lineTo(x + ex, y); ctx.moveTo(x - ex, y - 3); ctx.lineTo(x - ex, y + 3); ctx.moveTo(x + ex, y - 3); ctx.lineTo(x + ex, y + 3); ctx.stroke(); }
      ctx.beginPath();
      if (p.series === 'carga') ctx.arc(x, y, 4.2, 0, Math.PI * 2);
      else { ctx.moveTo(x, y - 5.2); ctx.lineTo(x + 4.8, y + 3.6); ctx.lineTo(x - 4.8, y + 3.6); ctx.closePath(); }
      if (p.included) ctx.fill(); else { ctx.fillStyle = c.bg; ctx.fill(); ctx.stroke(); }
      if (p === this.hover) { ctx.strokeStyle = c.textHi; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.stroke(); }
      this._hit.push({ x, y, p });
    }
    ctx.restore();

    if (!pts.length) {
      ctx.fillStyle = c.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `12px ${UI}`;
      ctx.fillText('Sin puntos de calibración registrados', (box.L + box.R) / 2, (box.T + box.B) / 2);
    }

    // Leyenda
    ctx.font = `11px ${UI}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    let lx = box.L + 10; const ly = box.T + 12;
    const item = (label, color, shape) => {
      ctx.fillStyle = color; ctx.beginPath();
      if (shape === 'c') ctx.arc(lx + 4, ly, 4, 0, Math.PI * 2);
      else if (shape === 't') { ctx.moveTo(lx + 4, ly - 5); ctx.lineTo(lx + 8.5, ly + 3.5); ctx.lineTo(lx - 0.5, ly + 3.5); ctx.closePath(); }
      else { ctx.rect(lx, ly - 1, 10, 2); }
      ctx.fill();
      ctx.fillStyle = c.textHi; ctx.fillText(label, lx + 14, ly);
      lx += ctx.measureText(label).width + 30;
    };
    item('Carga', c.carga, 'c'); item('Descarga', c.descarga, 't'); item('Lectura actual', c.live, 'l');

    // Tooltip
    if (this.hover) {
      const p = this.hover;
      const lines = [`Punto #${p.number} · ${p.series === 'carga' ? 'Carga' : 'Descarga'}${p.included ? '' : ' (excluido)'}`,
        `Masa: ${p.massG} g`, `ADC: ${p.adcMean.toFixed(1)} ± ${p.adcStd.toFixed(1)}`, `Tensión: ${p.mvMean.toFixed(0)} mV`];
      ctx.font = `11px ${MONO}`;
      const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 16, h = lines.length * 15 + 10;
      let tx = X(p.adcMean) + 12, ty = Y(p.massG) - h - 6;
      if (tx + w > this.w - 4) tx = X(p.adcMean) - w - 12;
      if (ty < 4) ty = Y(p.massG) + 10;
      ctx.fillStyle = 'rgba(10,14,18,0.94)'; ctx.strokeStyle = c.axis;
      ctx.fillRect(tx, ty, w, h); ctx.strokeRect(tx + 0.5, ty + 0.5, w, h);
      ctx.fillStyle = c.textHi; ctx.textBaseline = 'top';
      lines.forEach((l, i) => ctx.fillText(l, tx + 8, ty + 6 + i * 15));
    }
  }
}
