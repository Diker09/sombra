/**
 * storage.js — Persistencia local en el navegador (localStorage).
 *
 * Claves:
 *   fsr402.v1.current   calibración de trabajo (autoguardado en cada cambio)
 *   fsr402.v1.library   calibraciones guardadas por el usuario { id → calibración }
 *   fsr402.v1.settings  preferencias de la interfaz
 *
 * localStorage es por origen: los datos quedan asociados a http://localhost:8402.
 * Para respaldo permanente use "Exportar JSON".
 */
import { normalizeImported } from './calibration.js';

const K_CURRENT = 'fsr402.v1.current';
const K_LIBRARY = 'fsr402.v1.library';
const K_SETTINGS = 'fsr402.v1.settings';

function read(key) {
  try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch { return null; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (e) { console.warn('localStorage:', e); return false; }
}

export function loadCurrent() {
  const obj = read(K_CURRENT);
  if (!obj) return null;
  try { return normalizeImported(obj); } catch { return null; }
}
export function saveCurrent(cal) { return write(K_CURRENT, cal); }

export function listLibrary() {
  const lib = read(K_LIBRARY) || {};
  return Object.values(lib)
    .map(c => ({ id: c.id, name: c.name, modified: c.modified, saved: c.saved, count: (c.points || []).length }))
    .sort((a, b) => String(b.saved).localeCompare(String(a.saved)));
}
export function saveToLibrary(cal) {
  const lib = read(K_LIBRARY) || {};
  lib[cal.id] = { ...JSON.parse(JSON.stringify(cal)), saved: new Date().toISOString() };
  return write(K_LIBRARY, lib);
}
export function loadFromLibrary(id) {
  const lib = read(K_LIBRARY) || {};
  return lib[id] ? normalizeImported(lib[id]) : null;
}
export function deleteFromLibrary(id) {
  const lib = read(K_LIBRARY) || {};
  delete lib[id];
  return write(K_LIBRARY, lib);
}

export function loadSettings(defaults) { return { ...defaults, ...(read(K_SETTINGS) || {}) }; }
export function saveSettings(s) { return write(K_SETTINGS, s); }
