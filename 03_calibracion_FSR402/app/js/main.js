/**
 * main.js — Controlador de la aplicación.
 *
 * Flujo de datos:
 *   SerialManager ──líneas──► parseLine ──muestra──► onSample()
 *        ├─ StabilityMonitor (siempre que haya datos)
 *        ├─ CaptureSession   (si hay un registro de punto en curso)
 *        ├─ estimación de masa (curva activa)
 *        └─ si la adquisición está activa: SampleRing (gráficas) + AcquisitionLog (CSV)
 *
 * La interfaz se refresca en un bucle requestAnimationFrame: las gráficas
 * solo se redibujan si cambiaron y los textos se actualizan a ~10 Hz, de modo
 * que la recepción serial nunca queda bloqueada por el renderizado.
 */
import { PROTOCOL, parseLine } from './protocol.js';
import { SerialManager, describePort } from './serial.js';
import { SampleRing, AcquisitionLog, StabilityMonitor, RateMeter, fsrResistance } from './processing.js';
import { CaptureSession } from './capture.js';
import {
  createCalibration, addPoint, updatePoint, deletePoint, clearPoints,
  analyze, interpolate, normalizeImported, SERIES_LABEL,
} from './calibration.js';
import { TimeChart, CalibrationChart } from './charts.js';
import * as store from './storage.js';
import { exportPointsCSV, exportAcquisitionCSV, exportCalibrationJSON, readTextFile } from './exporter.js';
import { $, $$, f, esc, setText, toast, confirmDialog, dateTime } from './ui.js';
import { renderPoints, renderValidation, renderAnalysis, renderLibrary } from './views.js';

// ============================================================ Estado

const DEFAULT_SETTINGS = {
  windowSec: 30, yMode: 'auto', showRaw: true, showFilt: true,
  series: 'carga', captureSec: 3, waitStable: true,
  stabWindowSec: 2, stabStdMax: 8, stabRangeMax: 30, holdSec: 1, stableTimeoutSec: 60,
  hystThresholdPct: 5, estimationSeries: 'carga', calFullScale: false,
  csvFormat: 'es', autoStartAcq: true, ptFilter: 'all',
};

const S = {
  settings: store.loadSettings(DEFAULT_SETTINGS),
  cal: store.loadCurrent() || createCalibration(),
  analysis: null,
  status: 'disconnected',
  acquiring: false,
  ports: [],
  last: null,           // última muestra {raw, filt, mv, t}
  lastDataMs: 0,        // performance.now() de la última muestra válida
  lastT: 0,             // tiempo de la última muestra (s, base performance.now)
  chartT0: null,        // origen de tiempo de la gráfica
  stability: { state: 'insuficiente' },
  estimate: { status: 'nodata' },
  tare: null,           // {massG} — tara temporal, NO se guarda en la calibración
  capture: null,
  counters: { ok: 0, err: 0, lastOk: '', lastErr: '' },
  fw: '',
  uiDirty: true,
  calDirty: true,
};

const ring = new SampleRing(16384);           // > 300 s a 20 Hz
const log = new AcquisitionLog(1_000_000);    // ≈ 13.9 h a 20 Hz
const stab = new StabilityMonitor({ windowSec: S.settings.stabWindowSec, stdMax: S.settings.stabStdMax, rangeMax: S.settings.stabRangeMax });
const rate = new RateMeter();

const serial = new SerialManager({ onLines, onStatus });

const timeChart = new TimeChart($('#timeChart'), ring, { windowSec: S.settings.windowSec, yMode: S.settings.yMode, showRaw: S.settings.showRaw, showFilt: S.settings.showFilt });
const miniChart = new TimeChart($('#miniChart'), ring, { windowSec: 15, yMode: 'auto', showRaw: false, showFilt: true });
const calChart = new CalibrationChart($('#calChart'));
calChart.fullScale = S.settings.calFullScale;

const saveSettings = () => store.saveSettings(S.settings);

// ============================================================ Recepción de datos

function onLines(lines, tArrivalMs) {
  const samples = [];
  for (const line of lines) {
    const r = parseLine(line);
    if (r.kind === 'data') { samples.push(r); S.counters.ok++; S.counters.lastOk = line.trim(); }
    else if (r.kind === 'info') { S.fw = r.text; }
    else if (r.kind === 'error') { S.counters.err++; S.counters.lastErr = `${r.line.slice(0, 40)}  (${r.reason})`; }
  }
  if (!samples.length) return;
  // Las líneas llegan en lotes USB: se reparten hacia atrás con el periodo nominal
  // y se fuerza monotonía, para que la gráfica no muestre saltos verticales.
  const nominal = 1 / PROTOCOL.nominalRateHz;
  const tArr = tArrivalMs / 1000;
  const k = samples.length;
  samples.forEach((s, j) => {
    let t = tArr - (k - 1 - j) * nominal;
    if (t <= S.lastT) t = S.lastT + 0.001;
    S.lastT = t;
    onSample(t, s);
  });
  S.lastDataMs = tArrivalMs;
  rate.tick(tArrivalMs, k);
}

function onSample(t, s) {
  S.last = { ...s, t };
  stab.push(t, s.filt);
  S.stability = stab.evaluate();
  S.estimate = estimate(s.filt);

  if (S.capture) {
    S.capture.feed(t, s, S.stability.state);
    if (S.capture.state === 'done' || S.capture.state === 'error') finishCapture();
  }

  if (S.acquiring) {
    if (S.chartT0 === null) S.chartT0 = t;
    ring.push(t - S.chartT0, s.raw, s.filt, s.mv);
    const epoch = Date.now() - (performance.now() - t * 1000);
    if (!log.push(t * 1000, epoch, s.raw, s.filt, s.mv, S.estimate.status === 'ok' ? S.estimate.massG : NaN) && log.rows === log.maxRows && !S._logFullWarned) {
      S._logFullWarned = true;
      toast('El registro de adquisición alcanzó su límite (1 000 000 muestras). Exporte y descarte el registro para continuar grabando.', 'warn', 9000);
    }
  }
  S.uiDirty = true;
}

function estimate(adc) {
  const an = S.analysis;
  if (!an || !an.active) return { status: an && an.curves[an.activeKey]?.nodes.length >= 2 ? 'invalid' : 'nodata' };
  return interpolate(an.active, adc);
}

// ============================================================ Estado de la conexión

function onStatus(status, detail) {
  S.status = status;
  if (status === 'connected') {
    S.counters = { ok: 0, err: 0, lastOk: '', lastErr: '' };
    S.fw = ''; S.lastDataMs = performance.now(); stab.reset(); rate.reset();
    toast('Puerto abierto a 115200 baudios.', 'ok');
    if (S.settings.autoStartAcq) startAcquisition();
  }
  if (status === 'lost' || status === 'error') toast(detail || 'Error de comunicación.', 'err', 7000);
  if (status === 'lost' || status === 'disconnected' || status === 'error') {
    if (S.capture) { S.capture.abort('Captura cancelada: se cerró el puerto serial.'); finishCapture(); }
    if (S.acquiring) stopAcquisition(true);
    S.last = null; S.stability = { state: 'insuficiente' }; S.estimate = { status: 'nodata' }; stab.reset();
  }
  if (status === 'lost') refreshPorts();
  updateControls();
  S.uiDirty = true;
}

async function refreshPorts(selectPort) {
  const sel = $('#portSelect');
  const prev = selectPort || S.ports[sel.selectedIndex];
  S.ports = await serial.authorizedPorts();
  sel.innerHTML = S.ports.length
    ? S.ports.map((p, i) => `<option value="${i}">${esc(describePort(p).label)}</option>`).join('')
    : '<option value="-1">— ningún puerto autorizado —</option>';
  const i = S.ports.indexOf(prev);
  if (i >= 0) sel.selectedIndex = i;
  updateControls();
}

function selectedPort() {
  const i = Number($('#portSelect').value);
  return i >= 0 ? S.ports[i] : null;
}

async function connect() {
  let port = selectedPort();
  if (!port) {
    port = await serial.requestPort();
    if (!port) return;
    await refreshPorts(port);
  }
  try {
    await serial.connect(port);
    S.portLabel = describePort(port).label;
  } catch { /* el estado ya se notificó */ }
}

function startAcquisition() {
  if (S.status !== 'connected') return;
  S.acquiring = true;
  timeChart.set({ paused: false }); miniChart.set({ paused: false });
  updateControls();
}
function stopAcquisition(silent) {
  S.acquiring = false;
  timeChart.set({ paused: true }); miniChart.set({ paused: true });
  if (!silent) toast('Adquisición en pausa: la gráfica y el registro se detienen; las lecturas en vivo continúan.', 'info');
  updateControls();
}

// ============================================================ Calibración

function recalc() {
  S.analysis = analyze(S.cal, {
    estimationSeries: S.settings.estimationSeries,
    hystThresholdPct: S.settings.hystThresholdPct,
    noiseStdMax: S.settings.stabStdMax,
  });
  if (S.last) S.estimate = estimate(S.last.filt);
  S.calDirty = true;
}

function calChanged() {
  store.saveCurrent(S.cal);
  recalc();
  renderCalibration();
}

function renderCalibration() {
  renderPoints(S.cal, S.settings.ptFilter, S.settings.stabStdMax);
  renderValidation(S.analysis);
  renderAnalysis(S.analysis);
  calChart.setData(S.cal.points, S.analysis);
  const comb = $('#estSeries option[value="combinada"]');
  comb.disabled = !S.analysis.curves.combinada.allowed && S.settings.estimationSeries !== 'combinada';
  comb.title = S.analysis.curves.combinada.reason || '';
  $('#btnClearPoints').disabled = S.cal.points.length === 0;
  $('#btnExpPoints').disabled = S.cal.points.length === 0;
  renderCalMeta();
}

function renderCalMeta() {
  if (document.activeElement !== $('#calName')) $('#calName').value = S.cal.name;
  if (document.activeElement !== $('#calNotes')) $('#calNotes').value = S.cal.notes;
  $('#hwR').value = S.cal.hardware.rFixedOhm;
  $('#hwV').value = S.cal.hardware.vccMv;
  $('#calCreated').textContent = dateTime(S.cal.created);
  $('#calModified').textContent = dateTime(S.cal.modified);
  renderLibrary(store.listLibrary(), S.cal.id);
}

function dataFlowing() { return S.status === 'connected' && S.last && performance.now() - S.lastDataMs < 1500; }

function startCapture(massG, isZeroProcedure = false) {
  if (!dataFlowing()) { toast('No hay datos del sensor. Conecte el ESP32 y verifique que lleguen lecturas.', 'err'); return; }
  if (S.capture) return;
  const series = S.settings.series;

  // Aviso (no bloqueante) si la secuencia no corresponde a la serie elegida
  const prev = S.cal.points.filter(p => p.series === series).sort((a, b) => b.number - a.number)[0];
  if (prev && !isZeroProcedure) {
    if (series === 'carga' && massG < prev.massG) toast(`La masa (${massG} g) es menor que la anterior de la serie de carga (${prev.massG} g). Para estudiar histéresis registre las masas decrecientes en la serie «Descarga».`, 'warn', 8000);
    if (series === 'descarga' && massG > prev.massG) toast(`La masa (${massG} g) es mayor que la anterior de la serie de descarga (${prev.massG} g).`, 'warn', 8000);
  }

  S.capture = new CaptureSession({
    massG, series,
    windowSec: S.settings.captureSec,
    waitStable: S.settings.waitStable,
    holdSec: S.settings.holdSec,
    timeoutSec: S.settings.stableTimeoutSec,
    rangeMax: S.settings.stabRangeMax,
  });
  updateControls();
}

function finishCapture() {
  const c = S.capture;
  S.capture = null;
  const box = $('#capStatus');
  if (c.state === 'done') {
    const p = addPoint(S.cal, c.result);
    box.dataset.phase = 'done';
    $('#capText').textContent = `Punto #${p.number} registrado: ${p.massG} g · ADC ${f(p.adcMean, 1)} ± ${f(p.adcStd, 1)} (${p.nSamples} muestras).`;
    $('#capBar').style.width = '100%';
    if (!p.stableAtCapture) toast(`Punto #${p.number}: la lectura varió ${f(p.adcMax - p.adcMin, 0)} cuentas durante la captura (criterio ${S.settings.stabRangeMax}). Se marcó como inestable; puede excluirlo o repetirlo.`, 'warn', 9000);
    else toast(`Punto #${p.number} registrado (${SERIES_LABEL[p.series]}, ${p.massG} g).`, 'ok');
    calChanged();
    if (!p.isZero) { const mi = $('#massInput'); mi.select(); }
  } else {
    box.dataset.phase = 'error';
    $('#capText').textContent = c.error || 'Captura cancelada.';
    $('#capBar').style.width = '0';
    if (c.error && !/cancelad/i.test(c.error)) toast(c.error, 'err', 7000);
  }
  updateControls();
}

// ============================================================ Refresco de la interfaz

function updateControls() {
  const connected = S.status === 'connected';
  const supported = SerialManager.supported;
  $('#btnAuthorize').disabled = !supported || connected;
  $('#portSelect').disabled = !supported || connected;
  $('#btnConnect').disabled = !supported || connected || S.status === 'connecting';
  $('#btnDisconnect').disabled = !connected;
  $('#btnStart').disabled = !connected || S.acquiring;
  $('#btnPause').disabled = !S.acquiring;
  const capturing = !!S.capture;
  $('#btnCapture').disabled = !connected || capturing;
  $('#btnZero').disabled = !connected || capturing;
  $('#btnCancelCap').hidden = !capturing;
  $('#massInput').disabled = capturing;
  $$('#seriesSeg button').forEach(b => { b.disabled = capturing; b.classList.toggle('active', b.dataset.series === S.settings.series); });
  $('#btnExpAcq').disabled = log.rows === 0;
  $('#btnClearLog').disabled = log.rows === 0;
  setText($('#acqState'), S.acquiring ? 'Registrando' : (connected ? 'En pausa' : 'Detenida'));
}

const CONN_TEXT = { disconnected: 'Desconectado', connecting: 'Conectando…', connected: 'Conectado', lost: 'Conexión perdida', error: 'Error', nodata: 'Conectado · sin datos' };

function updateReadouts(now) {
  // Enlace
  let cs = S.status;
  if (cs === 'connected' && now - S.lastDataMs > 2000) cs = 'nodata';
  const cell = $('#connCell');
  if (cell.dataset.state !== cs) cell.dataset.state = cs;
  setText($('#connText'), CONN_TEXT[cs]);
  setText($('#portText'), S.status === 'connected' ? (S.portLabel || '—') : (selectedPort() ? describePort(selectedPort()).label : '—'));
  setText($('#rateText'), S.status === 'connected' ? `${f(rate.rate(now), 1)} Hz` : '— Hz');
  setText($('#linesText'), `${S.counters.ok} / ${S.counters.err}`);
  setText($('#fwText'), S.fw ? S.fw.split(' ').slice(0, 2).join(' ') : '—');
  setText($('#diagLast'), S.counters.lastOk || '—');
  setText($('#diagErr'), S.counters.lastErr || '—');
  setText($('#diagBytes'), String(serial.stats.bytes));
  setText($('#logInfo'), `${log.rows.toLocaleString('es-CO')} muestras · ${f(log.durationSec(), 1)} s`);
  setText($('#logInfo2'), `${log.rows.toLocaleString('es-CO')} muestras · ${f(log.durationSec(), 1)} s`);
  $('#btnExpAcq').disabled = log.rows === 0;
  $('#btnClearLog').disabled = log.rows === 0;

  // Lecturas
  const L = S.last;
  setText($('#roRaw'), L ? String(L.raw) : '—');
  setText($('#roFilt'), L ? String(L.filt) : '—');
  setText($('#roMv'), L ? String(L.mv) : '—');
  if (L) {
    const r = fsrResistance(L.mv, S.cal.hardware.vccMv, S.cal.hardware.rFixedOhm);
    setText($('#roR'), r === Infinity ? '∞' : (r === null ? '< 0' : (r >= 1e6 ? '> 1000' : f(r / 1000, r < 10000 ? 2 : 1))));
  } else setText($('#roR'), '—');
  $('#satWarn').hidden = !(L && L.filt >= 4090);

  // Estabilidad
  const st = S.stability;
  const box = $('#stabBox');
  const stState = L ? st.state : 'insuficiente';
  if (box.dataset.state !== stState) box.dataset.state = stState;
  setText($('#stabLabel'), !L ? 'SIN DATOS' : stState === 'estable' ? 'ESTABLE' : stState === 'variando' ? 'VARIANDO' : 'EVALUANDO…');
  setText($('#stabStd'), L && Number.isFinite(st.std) ? `${f(st.std, 2)} cuentas` : '—');
  setText($('#stabRange'), L && Number.isFinite(st.range) ? `${f(st.range, 0)} cuentas` : '—');
  setText($('#stabSlope'), L && Number.isFinite(st.slope) ? `${st.slope > 0 ? '+' : ''}${f(st.slope, 1)} cuentas/s` : '—');

  // Masa estimada
  updateWeight(L, st);

  // Progreso de captura
  if (S.capture && L) {
    const p = S.capture.progress(L.t);
    const cap = $('#capStatus');
    cap.dataset.phase = p.phase;
    $('#capBar').style.width = (p.frac * 100).toFixed(1) + '%';
    const what = S.capture.massG === 0 ? 'cero (0 g)' : `${S.capture.massG} g`;
    setText($('#capText'), p.phase === 'waiting'
      ? `Esperando estabilidad para ${what} (${SERIES_LABEL[S.capture.series]})… no toque el sensor.`
      : `Capturando ${what}: ${p.n} muestras · ${f(p.frac * S.capture.windowSec, 1)} / ${f(S.capture.windowSec, 1)} s`);
  }
  calChart.setLive(L ? { adc: L.filt, massG: S.estimate.status === 'ok' ? S.estimate.massG : NaN } : null);
}

function updateWeight(L, st) {
  const box = $('#weightBox');
  const e = S.estimate;
  const an = S.analysis;
  let state = 'none', val = '—', msg = '', noise = '—', net = '—';
  const curveName = an?.active ? SERIES_LABEL[an.activeKey] : '—';

  if (!an?.active) {
    state = an && an.curves[an.activeKey]?.nodes.length ? 'invalid' : 'none';
    msg = an?.activeReason && an.curves[an.activeKey]?.nodes.length ? 'Calibración no válida: ' + an.activeReason : 'Sin calibración válida — registre al menos 2 masas.';
  } else if (!L) {
    msg = 'Sin lectura del sensor';
  } else if (e.status === 'below') {
    state = 'out'; val = 'FUERA DE RANGO';
    msg = `ADC ${L.filt} < mínimo calibrado (${f(e.limit, 0)}). No se extrapola.`;
  } else if (e.status === 'above') {
    state = 'out'; val = 'FUERA DE RANGO';
    msg = `ADC ${L.filt} > máximo calibrado (${f(e.limit, 0)}). No se extrapola.`;
  } else if (e.status === 'ok') {
    state = 'ok';
    const disp = Number.isFinite(st.std) ? Math.abs(e.gPerCount) * st.std : NaN;
    const dec = Number.isFinite(disp) && disp < 0.5 ? 1 : 0;
    val = f(e.massG, dec);
    const ns = an.active.nodes;
    msg = `Tramo ${f(ns[e.segment].massG, 0)}–${f(ns[e.segment + 1].massG, 0)} g · ${f(Math.abs(e.gPerCount), 3)} g/cuenta`;
    noise = Number.isFinite(disp) ? `± ${f(disp, disp < 0.5 ? 2 : 1)} g` : '—';
    if (S.tare) net = `${f(e.massG - S.tare.massG, dec)} g`;
  }
  if (S.tare && state !== 'ok') net = 'N/D';
  if (box.dataset.state !== state) box.dataset.state = state;
  setText($('#weightVal'), val);
  setText($('#weightMsg'), msg);
  setText($('#weightCurve'), curveName);
  setText($('#weightNoise'), noise);
  setText($('#weightNet'), S.tare ? net + `  (tara ${f(S.tare.massG, 1)} g)` : '—');
  $('#btnTare').disabled = state !== 'ok';
  $('#btnClearTare').disabled = !S.tare;
  document.querySelector('.weight-u').style.visibility = state === 'out' ? 'hidden' : 'visible';
}

let lastUi = 0;
function frame(now) {
  if (now - lastUi > 100) {
    lastUi = now;
    updateReadouts(now);
  }
  if (isVisible('#tab-monitor') && timeChart.needsDraw()) timeChart.draw();
  if (isVisible('#tab-calib')) {
    if (miniChart.needsDraw()) miniChart.draw();
    if (calChart.needsDraw()) calChart.draw();
  }
  requestAnimationFrame(frame);
}
const isVisible = sel => document.querySelector(sel).classList.contains('active');

// ============================================================ Eventos de la interfaz

function bindUI() {
  // Pestañas
  $$('.tab').forEach(t => t.addEventListener('click', () => {
    $$('.tab').forEach(x => x.classList.toggle('active', x === t));
    $$('.tab-page').forEach(p => p.classList.toggle('active', p.id === 'tab-' + t.dataset.tab));
    // Los canvas ocultos tienen tamaño 0: se recalculan al mostrarse
    requestAnimationFrame(() => { [timeChart, miniChart, calChart].forEach(c => { c.resize(); c.dirty = true; }); });
  }));

  // Conexión
  $('#btnAuthorize').addEventListener('click', async () => {
    try { const p = await serial.requestPort(); if (p) await refreshPorts(p); }
    catch (e) { toast('No se pudo acceder al puerto: ' + (e.message || e), 'err'); }
  });
  $('#btnConnect').addEventListener('click', connect);
  $('#btnDisconnect').addEventListener('click', () => serial.disconnect());
  $('#portSelect').addEventListener('change', () => { S.uiDirty = true; });
  if (SerialManager.supported) {
    navigator.serial.addEventListener('connect', () => refreshPorts());
    navigator.serial.addEventListener('disconnect', () => setTimeout(refreshPorts, 300));
  }

  // Adquisición
  $('#btnStart').addEventListener('click', startAcquisition);
  $('#btnPause').addEventListener('click', () => stopAcquisition(false));

  // Gráfica temporal
  $('#tcWindow').value = String(S.settings.windowSec);
  $('#tcYMode').value = S.settings.yMode;
  $('#tcRaw').checked = S.settings.showRaw;
  $('#tcFilt').checked = S.settings.showFilt;
  $('#tcWindow').addEventListener('change', e => { S.settings.windowSec = Number(e.target.value); timeChart.set({ windowSec: S.settings.windowSec }); saveSettings(); });
  $('#tcYMode').addEventListener('change', e => { S.settings.yMode = e.target.value; timeChart.set({ yMode: S.settings.yMode }); saveSettings(); });
  $('#tcRaw').addEventListener('change', e => { S.settings.showRaw = e.target.checked; timeChart.set({ showRaw: e.target.checked }); saveSettings(); });
  $('#tcFilt').addEventListener('change', e => { S.settings.showFilt = e.target.checked; timeChart.set({ showFilt: e.target.checked }); saveSettings(); });
  $('#btnClearChart').addEventListener('click', () => { ring.clear(); S.chartT0 = null; timeChart.dirty = miniChart.dirty = true; });

  // Registro de puntos
  $$('#seriesSeg button').forEach(b => b.addEventListener('click', () => { S.settings.series = b.dataset.series; saveSettings(); updateControls(); }));
  $('#captureSec').value = S.settings.captureSec;
  $('#waitStable').checked = S.settings.waitStable;
  $('#captureSec').addEventListener('change', e => {
    const v = Number(e.target.value);
    if (Number.isFinite(v) && v >= 0.5 && v <= 60) { S.settings.captureSec = v; saveSettings(); } else e.target.value = S.settings.captureSec;
  });
  $('#waitStable').addEventListener('change', e => { S.settings.waitStable = e.target.checked; saveSettings(); });
  $('#btnCapture').addEventListener('click', () => {
    const raw = $('#massInput').value.trim().replace(',', '.');
    const m = Number(raw);
    if (raw === '' || !Number.isFinite(m) || m < 0) { toast('Introduzca la masa conocida en gramos (número ≥ 0).', 'err'); $('#massInput').focus(); return; }
    if (m === 0) { $('#btnZero').click(); return; }
    startCapture(m);
  });
  $('#massInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('#btnCapture').disabled) $('#btnCapture').click(); });
  $('#btnZero').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Registrar cero experimental',
      html: `<p>Retire <b>toda la carga</b> del sensor (incluido el soporte de las masas si no forma parte del montaje fijo) y no lo toque.</p>
             <p>Se registrará un punto de <b>0 g</b> en la serie <b>${SERIES_LABEL[S.settings.series]}</b>. Este cero forma parte de la curva; es distinto de la tara temporal.</p>`,
      okText: 'Registrar cero',
    });
    if (ok) startCapture(0, true);
  });
  $('#btnCancelCap').addEventListener('click', () => { if (S.capture) { S.capture.abort('Captura cancelada por el usuario.'); finishCapture(); } });

  // Curva
  $('#estSeries').value = S.settings.estimationSeries;
  $('#estSeries').addEventListener('change', e => { S.settings.estimationSeries = e.target.value; S.tare = null; saveSettings(); recalc(); renderCalibration(); });
  $('#calFull').checked = S.settings.calFullScale;
  $('#calFull').addEventListener('change', e => { S.settings.calFullScale = e.target.checked; calChart.fullScale = e.target.checked; calChart.dirty = true; saveSettings(); });

  // Tabla de puntos
  $('#ptFilter').value = S.settings.ptFilter;
  $('#ptFilter').addEventListener('change', e => { S.settings.ptFilter = e.target.value; saveSettings(); renderPoints(S.cal, S.settings.ptFilter, S.settings.stabStdMax); });
  $('#ptTable').addEventListener('click', async e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.closest('tr').dataset.id;
    const p = S.cal.points.find(q => q.id === id);
    if (!p) return;
    if (btn.dataset.act === 'del') {
      const ok = await confirmDialog({ title: `Eliminar punto #${p.number}`, html: `<p>${SERIES_LABEL[p.series]} · ${p.massG} g · ADC ${f(p.adcMean, 1)}</p><p>Esta acción no se puede deshacer. Si solo desea dejarlo fuera de la curva, use «Editar» y desmarque «Incluir».</p>`, okText: 'Eliminar', danger: true });
      if (ok) { deletePoint(S.cal, id); calChanged(); toast(`Punto #${p.number} eliminado.`, 'info'); }
    } else editPoint(p);
  });
  $('#btnClearPoints').addEventListener('click', async () => {
    const n = S.cal.points.length;
    const ok = await confirmDialog({ title: 'Limpiar todos los puntos', html: `<p>Se eliminarán <b>${n} puntos</b> de la calibración «${esc(S.cal.name)}».</p><p>Esta acción no se puede deshacer. Exporte el JSON antes si desea conservarlos.</p>`, okText: `Eliminar ${n} puntos`, danger: true });
    if (ok) { clearPoints(S.cal); S.tare = null; calChanged(); toast('Puntos eliminados.', 'info'); }
  });

  // Tara temporal (no modifica la calibración)
  $('#btnTare').addEventListener('click', () => { if (S.estimate.status === 'ok') { S.tare = { massG: S.estimate.massG }; toast(`Tara temporal aplicada: ${f(S.tare.massG, 1)} g. La calibración no se modifica.`, 'info'); } });
  $('#btnClearTare').addEventListener('click', () => { S.tare = null; });

  // Datos
  $('#calName').addEventListener('change', e => { S.cal.name = e.target.value.trim() || 'Calibración FSR402'; calChanged(); });
  $('#calNotes').addEventListener('change', e => { S.cal.notes = e.target.value; calChanged(); });
  $('#hwR').addEventListener('change', e => { const v = Number(e.target.value); if (v >= 100) { S.cal.hardware.rFixedOhm = v; calChanged(); } else renderCalMeta(); });
  $('#hwV').addEventListener('change', e => { const v = Number(e.target.value); if (v >= 1000 && v <= 3600) { S.cal.hardware.vccMv = v; calChanged(); } else renderCalMeta(); });
  $('#csvFormat').value = S.settings.csvFormat;
  $('#csvFormat').addEventListener('change', e => { S.settings.csvFormat = e.target.value; saveSettings(); });
  $('#btnExpPoints').addEventListener('click', () => exportPointsCSV(S.cal, S.settings.csvFormat));
  $('#btnExpAcq').addEventListener('click', () => exportAcquisitionCSV(log, S.cal.hardware, S.settings.csvFormat));
  $('#btnExpJson').addEventListener('click', () => exportCalibrationJSON(S.cal));
  $('#btnClearLog').addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Descartar registro de adquisición', html: `<p>Se descartarán ${log.rows.toLocaleString('es-CO')} muestras no exportadas. Los puntos de calibración no se ven afectados.</p>`, okText: 'Descartar', danger: true });
    if (ok) { log.clear(); S._logFullWarned = false; updateControls(); }
  });
  $('#btnNewCal').addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Nueva calibración', html: `<p>La calibración actual («${esc(S.cal.name)}», ${S.cal.points.length} puntos) será reemplazada en el espacio de trabajo.</p><p>Si no la ha guardado con nombre o exportado, se perderá.</p>`, okText: 'Crear nueva', danger: S.cal.points.length > 0 });
    if (ok) { const hw = S.cal.hardware; S.cal = createCalibration(); S.cal.hardware.rFixedOhm = hw.rFixedOhm; S.cal.hardware.vccMv = hw.vccMv; S.tare = null; calChanged(); }
  });
  $('#btnSaveLib').addEventListener('click', () => {
    if (store.saveToLibrary(S.cal)) { toast(`«${S.cal.name}» guardada en el navegador.`, 'ok'); renderCalMeta(); }
    else toast('No se pudo guardar (almacenamiento del navegador lleno o bloqueado).', 'err');
  });
  $('#libList').addEventListener('click', async e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.closest('.lib-item').dataset.id;
    if (btn.dataset.act === 'load') {
      const c = store.loadFromLibrary(id);
      if (!c) { toast('No se pudo leer la calibración guardada.', 'err'); return; }
      if (await confirmReplace(c)) { S.cal = c; S.tare = null; calChanged(); toast(`Calibración «${c.name}» cargada.`, 'ok'); }
    } else {
      const ok = await confirmDialog({ title: 'Eliminar calibración guardada', html: '<p>Se eliminará la copia guardada en el navegador. La calibración de trabajo actual no cambia.</p>', okText: 'Eliminar', danger: true });
      if (ok) { store.deleteFromLibrary(id); renderCalMeta(); }
    }
  });
  $('#fileImport').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const c = normalizeImported(JSON.parse(await readTextFile(file)));
      if (await confirmReplace(c)) { S.cal = c; S.tare = null; calChanged(); toast(`Calibración importada: «${c.name}», ${c.points.length} puntos.`, 'ok'); }
    } catch (err) {
      toast('Archivo no válido: ' + (err.message || err), 'err', 8000);
    }
  });

  // Criterios
  const cfg = [
    ['#cfgStabWin', 'stabWindowSec', 0.5, 30], ['#cfgStd', 'stabStdMax', 0, 1000], ['#cfgRange', 'stabRangeMax', 0, 4095],
    ['#cfgHold', 'holdSec', 0, 30], ['#cfgTimeout', 'stableTimeoutSec', 5, 600], ['#cfgHyst', 'hystThresholdPct', 0, 100],
  ];
  for (const [sel, key, min, max] of cfg) {
    const el = $(sel);
    el.value = S.settings[key];
    el.addEventListener('change', () => {
      const v = Number(el.value);
      if (!Number.isFinite(v) || v < min || v > max) { el.value = S.settings[key]; toast(`Valor fuera de rango (${min}–${max}).`, 'err'); return; }
      S.settings[key] = v; saveSettings(); applyStabilitySettings(); recalc(); renderCalibration();
    });
  }
  $('#cfgAutoStart').checked = S.settings.autoStartAcq;
  $('#cfgAutoStart').addEventListener('change', e => { S.settings.autoStartAcq = e.target.checked; saveSettings(); });

  // Diálogo de edición
  $('#dlgEdit').addEventListener('close', onEditClose);

  // Aviso al cerrar con datos sin exportar
  window.addEventListener('beforeunload', e => {
    if (log.rows > 0 || S.status === 'connected') { e.preventDefault(); e.returnValue = ''; }
  });
}

function applyStabilitySettings() {
  stab.configure({ windowSec: S.settings.stabWindowSec, stdMax: S.settings.stabStdMax, rangeMax: S.settings.stabRangeMax });
  setText($('#stabCrit'), `Criterio: σ ≤ ${f(S.settings.stabStdMax, 1)} y rango ≤ ${f(S.settings.stabRangeMax, 0)} cuentas en ${f(S.settings.stabWindowSec, 1)} s`);
}

async function confirmReplace(c) {
  if (!S.cal.points.length) return true;
  return confirmDialog({
    title: 'Reemplazar calibración de trabajo',
    html: `<p>Se cargará «${esc(c.name)}» (${c.points.length} puntos) y reemplazará la calibración actual «${esc(S.cal.name)}» (${S.cal.points.length} puntos).</p><p>Guarde o exporte la actual si desea conservarla.</p>`,
    okText: 'Cargar',
  });
}

let editingId = null;
function editPoint(p) {
  editingId = p.id;
  $('#editTitle').textContent = `Editar punto #${p.number}`;
  $('#editMass').value = p.massG;
  $('#editSeries').value = p.series;
  $('#editIncluded').checked = p.included;
  $('#editNote').value = p.note || '';
  $('#dlgEdit').returnValue = '';
  $('#dlgEdit').showModal();
}
function onEditClose() {
  if ($('#dlgEdit').returnValue !== 'ok' || !editingId) { editingId = null; return; }
  try {
    updatePoint(S.cal, editingId, {
      massG: Number(String($('#editMass').value).replace(',', '.')),
      series: $('#editSeries').value,
      included: $('#editIncluded').checked,
      note: $('#editNote').value,
    });
    calChanged();
    toast('Punto actualizado.', 'ok');
  } catch (e) { toast(e.message, 'err'); }
  editingId = null;
}

// ============================================================ Arranque

function init() {
  if (!SerialManager.supported) {
    $('#unsupportedBanner').hidden = false;
  } else if (!window.isSecureContext) {
    $('#unsupportedBanner').hidden = false;
    $('#unsupportedBanner').innerHTML = 'Web Serial requiere un contexto seguro. Abra la aplicación mediante <span class="mono">http://localhost:8402</span> (use <b>iniciar.bat</b> / <b>iniciar.sh</b>), no como archivo.';
  }
  bindUI();
  applyStabilitySettings();
  recalc();
  renderCalibration();
  refreshPorts();
  updateControls();
  timeChart.set({ paused: false }); miniChart.set({ paused: false });
  requestAnimationFrame(frame);
}

init();

// Acceso para depuración desde la consola del navegador (no se usa en la app).
window.__fsr402 = { S, ring, log, serial };
