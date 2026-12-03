/**
 * views.js — Renderizado de tablas y bloques de texto a partir del estado.
 * No contiene lógica de negocio: recibe datos ya analizados (calibration.js).
 */
import { $, esc, f, dateTime } from './ui.js';
import { SERIES, SERIES_LABEL, nodeSensitivity } from './calibration.js';

const tag = s => `<span class="tag ${s}">${SERIES_LABEL[s]}</span>`;

export function renderPoints(cal, filter, noiseStdMax) {
  const tbody = $('#ptTable tbody');
  const pts = cal.points.filter(p => filter === 'all' || p.series === filter).slice().sort((a, b) => a.number - b.number);
  $('#ptCount').textContent = String(cal.points.length);
  if (!pts.length) {
    tbody.innerHTML = `<tr><td class="empty" colspan="12">Sin puntos registrados. Comience con «Registrar cero» sin carga sobre el sensor.</td></tr>`;
    return;
  }
  tbody.innerHTML = pts.map(p => {
    const flags = [];
    if (!p.included) flags.push('<span class="tag off">excluido</span>');
    else flags.push('<span class="tag" style="color:var(--ok);border-color:#1d4a33">incluido</span>');
    if (!p.stableAtCapture || p.adcStd > noiseStdMax) flags.push('<span class="tag warn" title="Rango o σ por encima del criterio de estabilidad durante la captura">inestable</span>');
    if (p.adcMax >= 4090) flags.push('<span class="tag warn">saturación</span>');
    return `<tr class="${p.included ? '' : 'excluded'}" data-id="${esc(p.id)}">
      <td class="mono">${p.number}</td>
      <td>${tag(p.series)}${p.isZero ? '<span class="tag zero">cero</span>' : ''}</td>
      <td class="r">${f(p.massG, p.massG % 1 ? 2 : 0)}</td>
      <td class="r">${f(p.adcMean, 1)}</td>
      <td class="r">${f(p.adcMin, 0)}</td>
      <td class="r">${f(p.adcMax, 0)}</td>
      <td class="r">${f(p.adcStd, 2)}</td>
      <td class="r">${f(p.mvMean, 0)}</td>
      <td class="r">${p.nSamples}</td>
      <td class="mono">${esc(dateTime(p.timestamp))}</td>
      <td>${flags.join(' ')}${p.note ? ` <span title="${esc(p.note)}">📝</span>` : ''}</td>
      <td><div class="row-actions">
        <button class="icon-btn" data-act="edit" title="Editar masa, serie, inclusión o nota">Editar</button>
        <button class="icon-btn del" data-act="del" title="Eliminar punto">Eliminar</button>
      </div></td>
    </tr>`;
  }).join('');
}

/** Mensajes de validación de la curva seleccionada y de las series. */
export function renderValidation(an) {
  const box = $('#validation');
  const out = [];
  const key = an.activeKey;
  const sel = an.curves[key];

  if (an.active) {
    const [a0, a1] = an.active.adcRange, [m0, m1] = an.active.massRange;
    out.push(`<div class="msg ok"><b>Curva ${SERIES_LABEL[key].toLowerCase()} válida</b> · ${an.active.nodes.length} nodos · rango calibrado ${f(m0, 0)}–${f(m1, 0)} g (ADC ${f(a0, 0)}–${f(a1, 0)}). Interpolación lineal por tramos, sin extrapolación.</div>`);
  } else {
    out.push(`<div class="msg err"><b>Sin estimación de masa:</b> ${esc(an.activeReason || 'curva no válida')}</div>`);
  }
  const blocks = key === 'combinada' ? ['carga', 'descarga', 'combinada'] : [key, ...SERIES.filter(s => s !== key)];
  for (const k of blocks) {
    const cv = an.curves[k];
    const label = SERIES_LABEL[k];
    if (k !== key && cv.nodes.length === 0) continue;
    for (const e of cv.errors) out.push(`<div class="msg err"><b>${label}:</b> ${esc(e)}</div>`);
    for (const w of cv.warnings) out.push(`<div class="msg warn"><b>${label}:</b> ${esc(w)}</div>`);
    if (k === key) for (const i of cv.info) out.push(`<div class="msg info"><b>${label}:</b> ${esc(i)}</div>`);
  }
  const h = an.hysteresis;
  if (h.evaluable && h.significant) {
    out.push(`<div class="msg warn"><b>Histéresis:</b> diferencia máxima carga/descarga ${f(h.maxPct, 1)} % del rango (umbral ${f(h.thresholdPct, 1)} %). Las series se mantienen separadas.</div>`);
  }
  if (sel && key === 'combinada' && !an.curves.combinada.allowed) {
    out.push(`<div class="msg info">Seleccione la curva de carga o descarga para estimar mientras la combinada no esté habilitada.</div>`);
  }
  box.innerHTML = out.join('');
}

export function renderAnalysis(an) {
  // ---- tarjetas resumen
  const card = (cls, title, big, bigCls, lines) =>
    `<div class="sum ${cls}"><div class="sum-h">${title}</div><div class="sum-big ${bigCls}">${big}</div>${lines.map(l => `<div class="kv"><span>${l[0]}</span><b class="mono">${l[1]}</b></div>`).join('')}</div>`;
  const curveCard = k => {
    const c = an.curves[k];
    if (!c.nodes.length) return card(k, SERIES_LABEL[k], 'Sin datos', 'na', [['Nodos', '0']]);
    return card(k, SERIES_LABEL[k], c.valid ? 'VÁLIDA' : 'NO VÁLIDA', c.valid ? 'ok' : 'bad', [
      ['Nodos', String(c.nodes.length)],
      ['Masa', c.massRange ? `${f(c.massRange[0], 0)}–${f(c.massRange[1], 0)} g` : '—'],
      ['ADC', c.adcRange ? `${f(c.adcRange[0], 0)}–${f(c.adcRange[1], 0)}` : '—'],
    ]);
  };
  const h = an.hysteresis;
  const hCard = !h.evaluable
    ? card('hyst', 'Histéresis', 'N/D', 'na', [['Masas comunes', String(h.rows.length)], ['Requiere', '≥ 2 masas comunes']])
    : card('hyst', 'Histéresis máx.', `${f(h.maxPct, 1)} %`, h.significant ? 'warn' : 'ok', [
      ['Masas comunes', String(h.rows.length)],
      ['Error equiv. máx.', Number.isFinite(h.maxAbsG) ? `${f(h.maxAbsG, 1)} g` : '—'],
      ['Umbral', `${f(h.thresholdPct, 1)} %`],
    ]);
  const cb = an.curves.combinada;
  const cCard = `<div class="sum comb"><div class="sum-h">Curva combinada</div>
    <div class="sum-big ${cb.allowed ? 'ok' : 'na'}">${cb.allowed ? 'PERMITIDA' : 'BLOQUEADA'}</div>
    <div class="hint">${esc(cb.allowed ? 'Histéresis por debajo del umbral: puede seleccionarse para estimar.' : cb.reason)}</div></div>`;
  $('#summary').innerHTML = curveCard('carga') + curveCard('descarga') + hCard + cCard;

  // ---- histéresis
  $('#hystTable tbody').innerHTML = h.rows.length ? h.rows.map(r => `<tr>
    <td class="r">${f(r.massG, r.massG % 1 ? 2 : 0)}</td><td class="r">${f(r.adcCarga, 1)}</td><td class="r">${f(r.adcDescarga, 1)}</td>
    <td class="r">${r.dAdc > 0 ? '+' : ''}${f(r.dAdc, 1)}</td><td class="r">${f(r.pctSpan, 2)}</td><td class="r">${Number.isFinite(r.massErrG) ? (r.massErrG > 0 ? '+' : '') + f(r.massErrG, 1) : '—'}</td>
  </tr>`).join('') : `<tr><td class="empty" colspan="6">Registre las mismas masas en las series de carga y descarga para evaluar la histéresis.</td></tr>`;

  // ---- repetibilidad
  $('#repTable tbody').innerHTML = an.repeatability.length ? an.repeatability.map(r => `<tr>
    <td>${tag(r.series)}</td><td class="r">${f(r.massG, r.massG % 1 ? 2 : 0)}</td><td class="r">${r.n}</td><td class="mono">${r.numbers.map(n => '#' + n).join(' ')}</td>
    <td class="r">${f(r.adcMean, 1)}</td><td class="r">${f(r.adcStd, 2)}</td><td class="r">${f(r.range, 1)}</td><td class="r">${f(r.cvPct, 2)}</td><td class="r">${f(r.stdG, 2)}</td>
  </tr>`).join('') : `<tr><td class="empty" colspan="9">Repita una misma masa (retirar y volver a aplicar) en la misma serie para evaluar la repetibilidad.</td></tr>`;

  // ---- nodos
  const rows = [];
  for (const s of SERIES) {
    const c = an.curves[s];
    c.nodes.forEach((n, i) => {
      const sens = nodeSensitivity(c, i);
      rows.push(`<tr><td>${tag(s)}</td><td class="r">${f(n.massG, n.massG % 1 ? 2 : 0)}</td><td class="r">${f(n.adc, 1)}</td><td class="r">${f(n.mv, 0)}</td><td class="r">${n.n}</td><td class="r">${Number.isFinite(sens) ? f(sens, 3) : '—'}</td></tr>`);
    });
  }
  $('#nodeTable tbody').innerHTML = rows.join('') || `<tr><td class="empty" colspan="6">Sin nodos.</td></tr>`;
}

export function renderLibrary(items, currentId) {
  const box = $('#libList');
  if (!items.length) { box.innerHTML = '<div class="hint">No hay calibraciones guardadas con nombre.</div>'; return; }
  box.innerHTML = items.map(it => `<div class="lib-item" data-id="${esc(it.id)}">
    <div class="lib-name">${esc(it.name)}${it.id === currentId ? ' <span class="tag zero">actual</span>' : ''}<div class="lib-meta">${esc(dateTime(it.saved))} · ${it.count} puntos</div></div>
    <button class="icon-btn" data-act="load">Cargar</button>
    <button class="icon-btn del" data-act="del">Eliminar</button>
  </div>`).join('');
}
