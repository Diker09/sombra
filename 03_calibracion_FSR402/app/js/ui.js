/**
 * ui.js — Utilidades de interfaz: selectores, formato numérico, avisos y diálogos.
 */

export const $ = sel => document.querySelector(sel);
export const $$ = sel => Array.from(document.querySelectorAll(sel));

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Formato numérico con coma decimal (es-CO) y guion para valores no finitos. */
export function f(v, d = 1) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toLocaleString('es-CO', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function dateTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return d.toLocaleString('es-CO', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function setText(el, txt) { if (el.textContent !== txt) el.textContent = txt; }

export function toast(message, kind = 'info', ms = 4500) {
  const box = document.getElementById('toasts');
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = message;
  box.appendChild(t);
  while (box.children.length > 5) box.firstChild.remove();
  setTimeout(() => t.remove(), ms);
}

/**
 * Diálogo de confirmación modal.
 * @returns {Promise<boolean>}
 */
export function confirmDialog({ title, html, okText = 'Aceptar', danger = false }) {
  const dlg = document.getElementById('dlgConfirm');
  document.getElementById('cfTitle').textContent = title;
  document.getElementById('cfBody').innerHTML = html;
  const ok = document.getElementById('cfOk');
  ok.textContent = okText;
  ok.className = 'btn ' + (danger ? 'danger' : 'primary');
  dlg.returnValue = '';
  return new Promise(resolve => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
  });
}
