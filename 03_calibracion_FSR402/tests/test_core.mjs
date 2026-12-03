/**
 * Pruebas de los módulos sin DOM (protocolo, procesamiento, captura, calibración).
 * Ejecutar:  node tests/test_core.mjs
 */
import assert from 'node:assert/strict';
import { parseLine, LineSplitter } from '../app/js/protocol.js';
import { stats, StabilityMonitor, SampleRing, AcquisitionLog, fsrResistance } from '../app/js/processing.js';
import { CaptureSession } from '../app/js/capture.js';
import {
  createCalibration, addPoint, updatePoint, deletePoint, clearPoints,
  analyze, interpolate, normalizeImported,
} from '../app/js/calibration.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓', name); };

console.log('protocolo');
test('línea válida del ejemplo', () => assert.deepEqual(parseLine('1842,1839,1485'), { kind: 'data', raw: 1842, filt: 1839, mv: 1485 }));
test('tolera \\r', () => assert.equal(parseLine('0,0,0\r').kind, 'data'));
test('info # (aunque supere 64 caracteres)', () => assert.equal(parseLine('# FSR402-DAQ v1.0.0 fields=adc_inst,adc_filt,mv rate=20Hz ma=16 pin=GPIO34').kind, 'info'));
test('rechaza campos faltantes', () => assert.equal(parseLine('12,13').reason, 'campos'));
test('rechaza ADC > 4095', () => assert.equal(parseLine('4096,10,10').reason, 'rango_adc'));
test('rechaza no numérico / negativo / decimal', () => {
  for (const l of ['a,1,2', '-1,1,2', '1.5,1,2', '1,,2', 'ets Jun  8 2016 00:22:57']) assert.equal(parseLine(l).kind, 'error', l);
});
test('rechaza mV fuera de rango', () => assert.equal(parseLine('10,10,9999').reason, 'rango_mv'));
test('LineSplitter fragmentado', () => {
  const s = new LineSplitter();
  assert.deepEqual(s.push('184'), []);
  assert.deepEqual(s.push('2,1839,1485\n10,1'), ['1842,1839,1485']);
  assert.deepEqual(s.push('1,12\n'), ['10,11,12']);
});

console.log('procesamiento');
test('stats', () => { const s = stats([1, 2, 3, 4]); assert.equal(s.mean, 2.5); assert.ok(Math.abs(s.std - 1.2909944) < 1e-6); });
test('R_fsr', () => { assert.equal(fsrResistance(1650, 3300, 10000), 10000); assert.equal(fsrResistance(0, 3300, 10000), Infinity); });
test('SampleRing envuelve y lowerBound', () => {
  const r = new SampleRing(4);
  for (let i = 0; i < 6; i++) r.push(i, i, i, i);
  assert.equal(r.length, 4); assert.equal(r.t[r.idx(0)], 2); assert.equal(r.lowerBound(3.5), 2);
});
test('AcquisitionLog multi-bloque', () => {
  const l = new AcquisitionLog(10, 4); let n = 0;
  for (let i = 0; i < 12; i++) l.push(i * 50, i, i, i, i, NaN);
  l.forEach(() => n++); assert.equal(n, 10); assert.equal(l.full, true);
});
test('estabilidad', () => {
  const m = new StabilityMonitor({ windowSec: 1, stdMax: 3, rangeMax: 10 });
  for (let i = 0; i <= 25; i++) m.push(i * 0.05, 1000 + (i % 2));
  assert.equal(m.evaluate().state, 'estable');
  for (let i = 26; i <= 50; i++) m.push(i * 0.05, 1000 + i * 5);
  assert.equal(m.evaluate().state, 'variando');
});

console.log('captura');
test('captura con espera de estabilidad', () => {
  const c = new CaptureSession({ massG: 100, series: 'carga', windowSec: 1, waitStable: true, holdSec: 0.5 });
  let t = 0;
  for (; t < 1; t += 0.05) c.feed(t, { raw: 1, filt: 1, mv: 1 }, 'variando');
  assert.equal(c.state, 'waiting');
  for (; c.state !== 'done' && t < 5; t += 0.05) c.feed(t, { raw: 1500, filt: 1500 + Math.round(Math.sin(t * 9)), mv: 1200 }, 'estable');
  assert.equal(c.state, 'done'); assert.ok(Math.abs(c.result.adcMean - 1500) < 1.5); assert.ok(c.result.nSamples >= 19);
});

console.log('calibración');
function mk(mass, adc, series = 'carga', std = 2) {
  return { massG: mass, series, adcMean: adc, adcMin: adc - 3, adcMax: adc + 3, adcStd: std, rawMean: adc, rawStd: 8, mvMean: adc * 0.8, nSamples: 60, durationSec: 3 };
}
const cal = createCalibration('t');
[[0, 20], [50, 900], [100, 1500], [200, 2300], [500, 3100]].forEach(([m, a]) => addPoint(cal, mk(m, a)));
test('curva válida, interpolación por tramos', () => {
  const an = analyze(cal);
  assert.ok(an.curves.carga.valid);
  const r = interpolate(an.active, 1200);
  assert.equal(r.status, 'ok'); assert.ok(Math.abs(r.massG - 75) < 1e-9); // tramo 50–100 g
});
test('sin extrapolación', () => {
  const c = analyze(cal).active;
  assert.equal(interpolate(c, 10).status, 'below'); assert.equal(interpolate(c, 3200).status, 'above');
  assert.equal(interpolate(c, 3100).status, 'ok');
});
test('no monotónico ⇒ inválida, sin estimación', () => {
  const c2 = createCalibration('nm');
  [[0, 20], [50, 900], [100, 800]].forEach(([m, a]) => addPoint(c2, mk(m, a)));
  const an = analyze(c2);
  assert.equal(an.curves.carga.valid, false); assert.equal(an.active, null);
  assert.match(an.curves.carga.errors.join(' '), /No monotónico/);
  assert.equal(c2.points[2].adcMean, 800, 'los datos no se modifican');
});
test('lecturas repetidas detectadas', () => {
  const c3 = createCalibration('rep');
  [[0, 20], [10, 20], [50, 900]].forEach(([m, a]) => addPoint(c3, mk(m, a)));
  assert.match(analyze(c3).curves.carga.errors.join(' '), /Lecturas repetidas/);
});
test('repeticiones de masa se promedian y reportan repetibilidad', () => {
  addPoint(cal, mk(100, 1520));
  const an = analyze(cal);
  const node = an.curves.carga.nodes.find(n => n.massG === 100);
  assert.equal(node.n, 2); assert.equal(node.adc, 1510);
  assert.equal(an.repeatability.length, 1); assert.ok(an.repeatability[0].stdG > 0);
});
test('histéresis significativa bloquea combinada', () => {
  [[500, 3150], [200, 2600], [100, 1800], [50, 1100], [0, 40]].forEach(([m, a]) => addPoint(cal, mk(m, a, 'descarga')));
  const an = analyze(cal, { estimationSeries: 'combinada', hystThresholdPct: 5 });
  assert.equal(an.hysteresis.evaluable, true); assert.ok(an.hysteresis.significant);
  assert.equal(an.curves.combinada.allowed, false); assert.equal(an.active, null);
  const ad = analyze(cal, { estimationSeries: 'descarga' }); assert.ok(ad.active.valid);
});
test('histéresis pequeña permite combinada', () => {
  const c4 = createCalibration('h');
  [[0, 20], [100, 1500], [200, 2300]].forEach(([m, a]) => addPoint(c4, mk(m, a)));
  [[200, 2310], [100, 1520], [0, 25]].forEach(([m, a]) => addPoint(c4, mk(m, a, 'descarga')));
  const an = analyze(c4, { estimationSeries: 'combinada', hystThresholdPct: 5 });
  assert.equal(an.curves.combinada.allowed, true); assert.ok(an.active);
});
test('editar / excluir / eliminar / limpiar', () => {
  const p = cal.points[1];
  assert.throws(() => updatePoint(cal, p.id, { massG: -1 }));
  updatePoint(cal, p.id, { included: false, adcMean: 1 });
  assert.equal(p.included, false); assert.equal(p.adcMean, 900, 'ADC no editable');
  const n = cal.points.length; deletePoint(cal, p.id); assert.equal(cal.points.length, n - 1);
  const json = JSON.parse(JSON.stringify(cal));
  const back = normalizeImported(json); assert.equal(back.points.length, n - 1); assert.ok(back.nextNumber > Math.max(...back.points.map(q => q.number)));
  clearPoints(cal); assert.equal(cal.points.length, 0);
});
test('importación rechaza formato ajeno', () => assert.throws(() => normalizeImported({ format: 'x', points: [] })));

console.log(`\n${passed} pruebas superadas`);
