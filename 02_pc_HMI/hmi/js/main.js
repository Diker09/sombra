import { createStore, canCommand } from './state/store.js';
import { SimLink, BackendLink } from './comms/links.js';
import { ArmViewer } from './viewer/ArmViewer.js';
import { JointPanel } from './ui/JointPanel.js';
import { TelemetryPanel } from './ui/TelemetryPanel.js';
import { CalibrationPanel } from './ui/CalibrationPanel.js';

const $ = s => document.querySelector(s);
const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cfg = await (await fetch('config/brazo.json')).json();
const robot = await (await fetch('assets/robot/robot.json')).json();
const N = cfg.joints.length;
const D2R = Math.PI / 180;

// Gemelo 3D: ángulo del modelo = sign · (grados de motor + offset)   (config/brazo.json → twin)
const toModel = deg => (deg && deg.length === N && deg.every(v => v != null)
  ? deg.map((v, i) => cfg.joints[i].twin.sign * (v + cfg.joints[i].twin.offset) * D2R) : null);

const sim = new SimLink(cfg.joints, cfg.max_speed_deg_s);
const store = createStore({ mode: 'sim', hw: null, pending: null, notes: [], adopted: false });
const note = (msg, k = 'err') => store.set({ notes: [...store.get().notes, { msg, k, t: Date.now() }].slice(-4) });

const hw = new BackendLink(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`, h => {
  const s = store.get(), p = { hw: h };
  if (s.pending && h?.mcu?.mode === s.pending.mcu) p.pending = null;
  if (!s.adopted && h?.mcu) {                          // al abrir: adoptar el modo que ya tiene el STM32
    p.adopted = true;
    if (h.mcu.mode === 'MANUAL' || h.mcu.mode === 'TELEOP' || h.mcu.mode === 'CAL') p.mode = h.mcu.mode;
  }
  if (h?.joints) sim.setLimits(h.joints);
  store.set(p);
}, msg => note(msg));

const viewer = new ArmViewer($('#viewer'));
await viewer.load('assets/robot/', robot);
const joints = new JointPanel($('#joints'), command);
const telemetry = new TelemetryPanel($('#servos'), cfg.temp_max_c);
const sendCal = m => { if (!hw.send(m)) note('Sin conexión con el backend.'); };
const calibration = new CalibrationPanel($('#cal'), {
  onEnter: () => requestMcu('CAL', 'CAL'),
  onCancel: () => setMode('sim'),
  onSet: id => sendCal({ t: 'cal', id }),
  onReset: id => sendCal({ t: 'cal_reset', id }),
  onLimits: id => sendCal({ t: 'cal_limits', id }),
});
joints.setJoints(cfg.joints);

// ---------- órdenes ----------
const queued = new Map(); let flushT = 0;
function command(i, v) {
  const s = store.get(); if (!canCommand(s)) return;
  if (s.mode === 'sim') { sim.setTarget(i, v); return; }
  queued.set(i, v); if (!flushT) flushT = setTimeout(flush, 30);     // ~33 Hz mientras se arrastra
}
function flush() {
  flushT = 0;
  if (queued.size && canCommand(store.get())) {
    const deg = Array(N).fill(null); queued.forEach((v, i) => { deg[i] = v; }); hw.send({ t: 'target', deg });
  }
  queued.clear();
}

function requestMcu(mcuMode, uiMode) {
  if (!hw.send({ t: 'set_mode', mode: mcuMode })) { note('Sin conexión con el backend: no se pudo cambiar el modo del robot.'); return false; }
  store.set({ pending: { mcu: mcuMode, t: Date.now() }, mode: uiMode });
  return true;
}
function setMode(mode) {
  const s = store.get(); if (s.mode === mode && !s.pending) return;
  const linked = s.hw?.link.status === 'connected';
  if (mode === 'sim') {
    if (linked && s.hw.mcu?.mode !== 'IDLE' && s.hw.mcu?.mode !== 'STOP') requestMcu('IDLE', 'sim');   // el robot queda retenido
    else store.set({ mode: 'sim', pending: null });
    const real = s.hw?.reported; if (real?.every(v => v != null)) sim.setAll(real);                  // el gemelo parte de la pose real
    return;
  }
  if (!linked) { note('Sin enlace con el STM32: conecta el robot y el backend para usar este modo.'); return; }
  if (mode === 'CAL') {                                  // primero se retiene la pose; el torque se libera al confirmar en la pantalla
    const m = s.hw.mcu?.mode;
    if (m === 'CAL') store.set({ mode: 'CAL', pending: null });
    else if (m === 'IDLE' || m === 'STOP') store.set({ mode: 'CAL', pending: null });
    else requestMcu('IDLE', 'CAL');
    return;
  }
  requestMcu(mode, mode);
}
document.querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => setMode(b.dataset.mode); });
$('#arm').onclick = () => {
  const on = !store.get().hw?.mcu?.armed;
  if (!hw.send({ t: 'arm', on })) note('Sin conexión con el backend.');
};
$('#stop').onclick = () => {
  sim.stop(); flushT && clearTimeout(flushT); flushT = 0; queued.clear();
  const s = store.get();
  if (s.hw?.link.status === 'connected' || s.mode !== 'sim') { if (!hw.send({ t: 'stop' })) note('PARO NO enviado: sin conexión con el backend.'); }
};
$('#rearm').onclick = () => { const m = store.get().mode; requestMcu(m === 'sim' || m === 'CAL' ? 'IDLE' : m, m); };
$('#theme').onclick = () => {
  const dark = getComputedStyle(document.documentElement).colorScheme === 'dark';
  document.documentElement.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('sombra-theme', document.documentElement.dataset.theme); } catch {}
  applyTheme();
};
function applyTheme() {
  const cs = getComputedStyle(document.documentElement), v = k => cs.getPropertyValue(k).trim();
  viewer.setTheme({ pri: v('--pri'), line: v('--line'), muted: v('--muted') });
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
applyTheme();
setInterval(() => {
  const s = store.get();
  if (s.pending && Date.now() - s.pending.t > 2500) { store.set({ pending: null }); note(`El STM32 no confirmó el modo ${s.pending.mcu}.`); }
  if (s.notes.some(n => Date.now() - n.t > 8000)) store.set({ notes: s.notes.filter(n => Date.now() - n.t <= 8000) });
}, 500);

// ---------- estado (chip principal) ----------
function stateOf(s) {
  const h = s.hw, mcu = h?.mcu;
  if (s.mode === 'sim') {
    if (mcu?.mode === 'STOP') return ['c', 'SIMULACIÓN · ROBOT EN PARADA', 'Solo el gemelo se mueve; el robot retiene su posición.', true];
    return ['n', 'SIMULACIÓN', 'Solo se mueve el gemelo: el robot no recibe órdenes.'];
  }
  if (!h) return ['c', 'SIN BACKEND', 'Abre la HMI desde la dirección que muestra server.py.'];
  if (h.link.status !== 'connected') return ['c', 'SIN ENLACE CON EL STM32', h.link.status === 'stale' ? 'El puerto está abierto pero no llegan tramas.' : 'Puerto serie cerrado.'];
  if (s.pending) return ['v', 'CAMBIANDO DE MODO…', 'Esperando confirmación del STM32.'];
  if (mcu.mode === 'STOP') return ['c', 'PARADA SEGURA', mcu.overtemp ? 'Sobretemperatura: torque liberado en el servo afectado.' : 'Posición retenida. Pulsa Rearmar para continuar.', true];
  if (mcu.hold) return ['a', 'RETENCIÓN', s.mode === 'TELEOP' ? 'Sin tramas del maestro: brazo congelado.' : 'Sin tramas de la PC: brazo congelado.'];
  if (s.mode === 'CAL') {
    if (mcu.mode === 'CAL') return ['a', 'CALIBRACIÓN · SIN TORQUE', 'Sujeta el brazo. Los servos se mueven a mano; la HMI no ordena posiciones.'];
    return ['v', 'CALIBRACIÓN · EN ESPERA', 'Confirma en la tarjeta para liberar el torque.'];
  }
  if (mcu.mode === 'TELEOP') return ['t', 'TELEOPERACIÓN', 'Manda el maestro. La HMI solo monitorea.'];
  if (mcu.mode === 'MANUAL') {
    if (mcu.armed && h.you_own) return ['ok', 'HMI → ROBOT', 'El robot replica el gemelo (≤ 60 °/s).'];
    if (mcu.armed) return ['a', 'HMI → ROBOT · OTRA HMI', 'Otra tablet o PC tiene el mando.'];
    return ['v', 'HMI → ROBOT · SIN HABILITAR', 'Pulsa Habilitar para que el robot siga al gemelo.'];
  }
  return ['n', 'EN ESPERA', 'Posición retenida.'];
}

const KPI = (k, v, kind = '') => `<div data-k="${kind}"><dt>${k}</dt><dd>${esc(v)}</dd></div>`;
function render(s) {
  const h = s.hw, link = h?.link, mcu = h?.mcu, phys = s.mode !== 'sim', ok = canCommand(s), conn = link?.status === 'connected';
  document.querySelectorAll('[data-mode]').forEach(b => {
    b.setAttribute('aria-checked', b.dataset.mode === s.mode);
    b.classList.toggle('pending', !!s.pending && b.dataset.mode === s.mode);
  });
  const arm = $('#arm');
  arm.hidden = !(s.mode === 'MANUAL' && mcu?.mode === 'MANUAL');
  arm.setAttribute('aria-pressed', !!mcu?.armed);
  arm.querySelector('span').textContent = mcu?.armed ? 'Habilitado' : 'Habilitar';
  arm.disabled = !!h?.other_owns || !conn;

  const [k, label, sub, rearm] = stateOf(s);
  $('#state').dataset.k = k; $('#state-label').textContent = label; $('#state-sub').textContent = sub;
  $('#rearm').hidden = !rearm || !conn;

  const age = link?.age_ms;
  $('#kpis').innerHTML = [
    KPI('Backend', h ? 'Conectado' : 'Sin conexión', h ? 'ok' : 'bad'),
    KPI('STM32', !link ? '—' : conn ? `${link.port} · fw ${link.fw ?? '?'}` : link.status === 'stale' ? 'Sin tramas' : 'Puerto cerrado', !link ? '' : conn ? 'ok' : 'bad'),
    KPI('Posición', conn ? `${link.rate_hz} Hz` : '—'),
    KPI('Último paquete', age == null ? '—' : `${age} ms`, age == null ? '' : age > 200 ? 'warn' : ''),
    KPI('Tramas inválidas', link ? link.bad : '—', link?.bad ? 'warn' : ''),
  ].join('');

  const jdef = h?.joints ?? cfg.joints;
  joints.setJoints(jdef);
  $('#joints-hint').textContent = h?.joints?.[0]?.src === 'stm32' ? 'grados de motor · límites leídos del STM32' : 'grados de motor · límites de config/brazo.json';
  $('#legend-real').textContent = phys ? (link?.emulated ? 'Real (EMULADOR)' : 'Real (STM32)') : 'Simulado';

  const isCal = s.mode === 'CAL';
  $('#cal-card').hidden = !isCal; $('#joints-card').hidden = isCal;
  if (isCal) calibration.update({
    phase: !conn ? 'lost' : mcu?.mode === 'CAL' ? 'live' : s.pending?.mcu === 'CAL' ? 'entering' : 'gate',
    busy: !!s.pending && s.pending.mcu !== 'CAL', cal: h?.cal ?? null, joints: jdef, emulated: !!link?.emulated });

  telemetry.update(h);
  const tsrc = $('#tel-src');
  tsrc.textContent = !conn ? 'SIN DATOS' : link.emulated ? 'EMULADOR · NO ES HARDWARE' : 'HARDWARE';
  tsrc.dataset.k = !conn ? '' : link.emulated ? 'emu' : 'hw';

  const al = s.notes.map(n => [n.k, n.msg]);
  if (h && conn) {
    if (link.emulated) al.push(['warn', 'EMULADOR: estos datos NO provienen del brazo real.']);
    const miss = h.servos.map((v, i) => (v && !v.ok ? `${h.joints[i].name} (ID ${v.id})` : null)).filter(Boolean);
    if (miss.length) al.push(['err', `Servos sin respuesta: ${miss.join(', ')}.`]);
    const hot = h.servos.filter(v => v?.ok && v.temp != null && v.temp >= cfg.temp_max_c * 0.85);
    if (hot.length) al.push(['warn', `Temperatura alta: ${hot.map(v => `ID ${v.id} ${v.temp} °C`).join(', ')} (límite ${cfg.temp_max_c} °C).`]);
    if (h.other_owns) al.push(['warn', 'Otra HMI tiene el mando del robot.']);
  }
  if (s.mode === 'TELEOP' && conn && mcu?.mode === 'TELEOP')
    al.push(['info', 'El firmware aún no recibe tramas del HC-12: sin maestro, el STM32 retiene y a los 2 s pasa a PARADA SEGURA.']);
  (h?.events ?? []).slice().reverse().forEach(e => al.push([e.level === 'info' ? 'log' : e.level, e.msg, e.time]));
  $('#alerts').innerHTML = al.map(([k, m, t]) => `<li data-k="${k}">${t ? `<time>${t}</time>` : ''}${esc(m)}</li>`).join('')
    || '<li data-k="log">Sin avisos</li>';
  render.ok = ok;
}
store.subscribe(render); render(store.get());

// ---------- lazo de dibujo ----------
let t0 = performance.now();
(function loop(t) {
  const dt = Math.min((t - t0) / 1000, 0.1); t0 = t;
  const s = store.get(), phys = s.mode !== 'sim', h = s.hw;
  sim.step(dt);
  const ordered = phys ? h?.ordered ?? null : sim.target;
  const real = phys ? h?.reported ?? null : sim.pos;
  const src = !phys ? 'sim' : h?.link.emulated ? 'emu' : 'hw';
  const enabled = (h?.joints ?? cfg.joints).map(() => canCommand(s));
  joints.update(ordered, real, enabled, src, cfg.track_ok_deg);
  const mReal = toModel(real), mOrd = toModel(ordered);
  viewer.setPose('real', mReal); viewer.setPose('ordered', mOrd);
  const msg = $('#viewer-msg');
  const missing = phys && h ? h.joints.filter((_, i) => real?.[i] == null).map(j => j.name) : [];
  msg.hidden = !phys || (!!h && !missing.length);
  if (!msg.hidden) msg.textContent = !h ? 'Sin datos del hardware: la pose real no se dibuja.' : `Pose real no dibujada: falta la posición de ${missing.join(', ')}.`;
  viewer.render(); requestAnimationFrame(loop);
})(t0);
