const f1 = v => (v == null ? '—' : v.toFixed(1) + '°');
const TAG = { sim: 'SIM', hw: 'HW', emu: 'EMU' };

/** Una fila por articulación: slider + número = posición ORDENADA; "Real" = posición medida (con su origen).
 *  La marca verde oliva sobre el slider indica la posición real. */
export class JointPanel {
  constructor(host, onCommand) { this.host = host; this.onCommand = onCommand; this.rows = []; this.sig = ''; }

  setJoints(joints) {                       // reconstruye solo si cambian nombres o límites
    const sig = JSON.stringify(joints.map(j => [j.id, j.name, j.min, j.max]));
    if (sig === this.sig) return; this.sig = sig;
    this.host.textContent = '';
    this.rows = joints.map((j, i) => {
      const el = document.createElement('div'); el.className = 'joint';
      el.innerHTML = `
        <div class="jhead"><span class="jid">ID ${j.id}</span><b class="jname">${j.name}</b>
          <span class="delta" title="Error de seguimiento: ordenada − real (meta ≤ 2° en régimen)">Δ —</span></div>
        <div class="jctl"><div class="track"><input type="range" min="${j.min}" max="${j.max}" step="0.5" aria-label="${j.name}, posición ordenada en grados"></div>
          <label class="num"><input type="number" inputmode="decimal" min="${j.min}" max="${j.max}" step="0.5" aria-label="${j.name} en grados"><span>°</span></label></div>
        <div class="jvals"><span><i class="sw ghost"></i>Ordenada <b class="o">—</b></span>
          <span><i class="sw solid"></i>Real <b class="r">—</b> <em class="src"></em></span>
          <span class="rng">${j.min}° … ${j.max}°</span></div>`;
      const [sl, num] = el.querySelectorAll('input');
      const row = { j, el, sl, num, drag: false, track: el.querySelector('.track'), o: el.querySelector('.o'), r: el.querySelector('.r'),
        src: el.querySelector('.src'), d: el.querySelector('.delta') };
      const emit = v => { v = +v; if (Number.isFinite(v)) this.onCommand(i, Math.min(j.max, Math.max(j.min, v))); };
      sl.addEventListener('input', () => { this.fill(row, +sl.value); emit(sl.value); });
      sl.addEventListener('pointerdown', () => { row.drag = true; });
      num.addEventListener('change', () => emit(num.value));
      this.host.append(el);
      return row;
    });
    const release = () => this.rows.forEach(r => { r.drag = false; });
    addEventListener('pointerup', release); addEventListener('pointercancel', release);
  }
  pct(r, v) { return ((v - r.j.min) / (r.j.max - r.j.min)) * 100; }
  fill(r, v) { r.sl.style.setProperty('--fill', this.pct(r, v) + '%'); }

  /** ordered/real: grados[] (puede tener null) o null. enabled: bool[]. src: 'sim'|'hw'|'emu'. okDeg: meta de seguimiento. */
  update(ordered, real, enabled, src, okDeg) {
    this.rows.forEach((r, i) => {
      const o = ordered?.[i] ?? null, re = real?.[i] ?? null;
      r.sl.disabled = r.num.disabled = !enabled[i]; r.el.classList.toggle('locked', !enabled[i]);
      const shown = o ?? re;                                    // sin orden: el slider muestra la posición real
      if (shown != null && !r.drag) { r.sl.value = shown; this.fill(r, shown); }
      if (document.activeElement !== r.num) r.num.value = shown == null ? '' : (+shown).toFixed(1);
      r.o.textContent = f1(o); r.r.textContent = f1(re);
      r.src.textContent = re == null ? '' : TAG[src]; r.src.dataset.k = re == null ? '' : src;
      r.track.style.setProperty('--real', (re == null ? 0 : this.pct(r, re)) + '%');
      r.track.style.setProperty('--real-on', re == null ? 0 : 1);
      const d = o != null && re != null ? o - re : null;
      r.d.textContent = d == null ? 'Δ —' : `Δ ${Math.abs(d).toFixed(1)}°`;
      r.d.dataset.k = d != null && Math.abs(d) <= okDeg ? 'ok' : '';
    });
  }
}
