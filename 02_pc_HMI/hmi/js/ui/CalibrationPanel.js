const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CENTER = 2048, MAXS = 4095, EDGE = 60, TOL = 8;
const deg = steps => (steps - CENTER) * 360 / 4096;          // grados con el cero en 2048 (DIR = +1)
const sgn = (v, d = 1) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d) + '°';
const pct = s => Math.max(0, Math.min(100, s / MAXS * 100));

/** Pantalla de calibración del cero. Muestra los pasos CRUDOS que lee cada servo (trama K del STM32),
 *  el recorrido que se ha visto moviendo la articulación a mano y deja fijar la pose actual como 2048 pasos.
 *  No inventa nada: sin trama K reciente, la fila queda "Sin lectura". */
export class CalibrationPanel {
  constructor(host, a) {
    this.host = host; this.a = a; this.sig = ''; this.rows = []; this.pend = {}; this.confirmAll = 0; this.view = null;
    host.innerHTML = `
      <div class="cal-gate" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17.2v.1"/></svg>
        <h3>Antes de empezar</h3>
        <p>Al entrar, los <b>6 servos quedan sin torque</b>. El brazo puede caer por su propio peso.</p>
        <p>Sujétalo con la mano o apóyalo en una posición de reposo.</p>
        <div class="cal-gate-actions">
          <button type="button" class="btn go" data-a="enter"><span>Soltar torque y calibrar</span></button>
          <button type="button" class="btn ghost" data-a="cancel">Cancelar</button>
        </div>
        <p class="cal-gate-sub" aria-live="polite"></p>
      </div>
      <div class="cal-live" hidden>
        <div class="cal-banner" role="status"><span class="dot"></span><b>SIN TORQUE</b><span class="cal-banner-t">Sujeta el brazo. Al salir de este modo se retiene la pose en la que lo dejes.</span></div>
        <div class="cal-take" hidden><span></span><button type="button" class="btn small" data-a="take">Tomar el control</button></div>
        <ol class="cal-steps">
          <li>Lleva una articulación a la pose que quieres como <b>0°</b>.</li>
          <li>Pulsa <b>Fijar 0 aquí</b>: esa pose pasa a leer <b>2048 pasos</b>.</li>
          <li>Muévela hasta sus dos topes: la barra marca el recorrido y avisa si toca el paso 0 o 4095.</li>
        </ol>
        <div class="cal-bulk">
          <button type="button" class="btn small" data-a="all">Fijar 0 en los seis</button>
          <button type="button" class="btn small ghost" data-a="reset">Reiniciar recorridos</button>
        </div>
        <div class="cal-rows"></div>
        <details class="cal-export">
          <summary>Límites medidos para <code>brazo_config.c</code></summary>
          <p class="hint">Copia estas líneas cuando hayas llevado cada articulación a sus dos topes. Los límites de trabajo quedan 3° dentro de cada tope.</p>
          <textarea readonly rows="9" spellcheck="false" aria-label="Límites medidos"></textarea>
          <button type="button" class="btn small" data-a="copy">Copiar</button>
        </details>
      </div>`;
    const q = s => host.querySelector(s);
    this.gate = q('.cal-gate'); this.live = q('.cal-live'); this.take = q('.cal-take'); this.box = q('.cal-rows');
    this.sub = q('.cal-gate-sub'); this.ta = q('textarea'); this.allBtn = q('[data-a="all"]'); this.bulk = q('.cal-bulk');
    host.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
      const act = b.dataset.a, v = this.view;
      if (act === 'enter') a.onEnter(); else if (act === 'cancel') a.onCancel(); else if (act === 'take') a.onEnter();
      else if (act === 'reset') a.onReset(0);
      else if (act === 'all') {
        if (Date.now() > this.confirmAll) { this.confirmAll = Date.now() + 4000; this.paintAll(); return; }
        this.confirmAll = 0; v.joints.forEach(j => { this.pend[j.id] = Date.now(); }); a.onSet(0);
      } else if (act === 'copy') this.copy(b);
      else if (act === 'set') { const id = +b.closest('.cal-row').dataset.id; this.pend[id] = Date.now(); a.onSet(id); }
      else if (act === 'unlimit') a.onLimits(+b.closest('.cal-row').dataset.id);
      else if (act === 'rst') a.onReset(+b.closest('.cal-row').dataset.id);
    });
  }

  copy(btn) {
    const done = () => { btn.textContent = 'Copiado'; setTimeout(() => { btn.textContent = 'Copiar'; }, 1500); };
    this.ta.focus(); this.ta.select();
    try { navigator.clipboard?.writeText(this.ta.value).then(done, () => { document.execCommand('copy'); done(); }); }
    catch { try { document.execCommand('copy'); done(); } catch { /* el texto queda seleccionado */ } }
  }

  build(joints) {
    const sig = JSON.stringify(joints.map(j => [j.id, j.name])); if (sig === this.sig) return; this.sig = sig;
    this.box.textContent = '';
    this.rows = joints.map(j => {
      const el = document.createElement('article'); el.className = 'cal-row'; el.dataset.id = j.id;
      el.innerHTML = `
        <header><span class="jid">ID ${j.id}</span><b>${esc(j.name)}</b><span class="chip">—</span></header>
        <div class="cal-read">
          <div class="cal-num"><span class="cal-steps-v mono">—</span><small>pasos</small></div>
          <div class="cal-deg mono">—</div>
          <button type="button" class="btn small set" data-a="set">Fijar 0 aquí</button>
        </div>
        <div class="gauge" role="img"><i class="gz lo"></i><i class="gz hi"></i><i class="grange"></i><i class="gmid"></i><i class="gpin"></i></div>
        <div class="gscale mono"><span>0</span><span>2048</span><span>4095</span></div>
        <div class="cal-travel"><span class="tv">—</span><button type="button" class="link" data-a="rst" aria-label="Reiniciar el recorrido de ${esc(j.name)}">Reiniciar</button></div>
        <p class="cal-note" hidden></p>`;
      this.box.append(el);
      const q = s => el.querySelector(s);
      return { el, j, chip: q('.chip'), steps: q('.cal-steps-v'), deg: q('.cal-deg'), set: q('.set'), g: q('.gauge'),
        tv: q('.tv'), note: q('.cal-note') };
    });
  }

  /** v = { phase: 'gate'|'entering'|'live'|'lost', busy, cal, joints, emulated } */
  update(v) {
    this.view = v;
    this.gate.hidden = !(v.phase === 'gate' || v.phase === 'entering' || v.phase === 'lost');
    this.live.hidden = v.phase !== 'live';
    const enter = this.gate.querySelector('[data-a="enter"]');
    enter.disabled = v.phase !== 'gate' || v.busy;
    this.sub.textContent = v.phase === 'lost' ? 'Sin enlace con el STM32: conecta el robot y el backend.'
      : v.phase === 'entering' ? 'Esperando confirmación del STM32…' : v.busy ? 'Reteniendo la posición actual…' : '';
    if (v.phase !== 'live') return;

    const cal = v.cal; this.build(v.joints);
    const own = !!cal?.you_own, other = !!cal?.other_owns;
    this.take.hidden = own;
    this.take.querySelector('span').textContent = other ? 'Otra HMI está calibrando.' : 'Esta HMI no tiene el control de la calibración.';
    this.take.querySelector('button').hidden = other;
    this.live.querySelector('.cal-banner-t').textContent = v.emulated
      ? 'EMULADOR: los pasos son simulados, no hay servos reales.'
      : 'Sujeta el brazo. Al salir de este modo se retiene la pose en la que lo dejes.';
    this.live.classList.toggle('emu', !!v.emulated);
    this.bulk.querySelectorAll('button').forEach(b => { b.disabled = !own; });
    this.paintAll();

    this.rows.forEach((r, i) => this.paintRow(r, i, cal, own));
    this.ta.value = this.snippet(v.joints, cal);
  }

  paintAll() {
    const arm = Date.now() < this.confirmAll;
    this.allBtn.textContent = arm ? '¿Confirmar? Todas las poses actuales pasan a 0°' : 'Fijar 0 en los seis';
    this.allBtn.classList.toggle('armed', arm);
  }

  paintRow(r, i, cal, own) {
    const id = r.j.id, raw = cal?.raw?.[i] ?? null, res = cal?.res?.[id], info = cal?.info?.[id];
    const mn = cal?.min?.[i], mx = cal?.max?.[i];
    const pend = this.pend[id] && Date.now() - this.pend[id] < 8000 && !(res && res.ago * 1000 < Date.now() - this.pend[id] + 400);
    if (!pend) delete this.pend[id];

    let k = '', chip = 'Sin fijar';
    if (raw == null) { k = 'bad'; chip = 'Sin lectura'; }
    else if (pend) { k = 'acc'; chip = 'Fijando…'; }
    else if (res && !res.ok) { k = 'bad'; chip = res.before < 0 ? 'No respondió' : 'Falló'; }
    else if (res?.ok) { k = 'ok'; chip = `Cero fijado · ${res.before} → ${res.after}`; }
    else if (Math.abs(raw - CENTER) <= TOL) chip = 'En 2048';
    r.el.dataset.k = k; r.chip.textContent = chip; r.chip.dataset.k = k;

    r.steps.textContent = raw == null ? '—' : raw;
    r.deg.textContent = raw == null ? '—' : sgn(deg(raw)) + ' desde 2048';
    r.set.disabled = !own || raw == null || !!pend;
    r.el.querySelector('.link').disabled = !own;

    const g = r.g;
    g.style.setProperty('--pos', raw == null ? 0 : pct(raw) + '%'); g.style.setProperty('--pin', raw == null ? 0 : 1);
    g.style.setProperty('--r0', mn == null ? 0 : pct(mn) + '%'); g.style.setProperty('--r1', mx == null ? 0 : pct(MAXS - mx) + '%');
    g.style.setProperty('--rng', mn == null ? 0 : 1);
    g.setAttribute('aria-label', raw == null ? 'Sin lectura' : `Posición ${raw} de 4095 pasos`);

    let tv = 'Mueve la articulación a sus dos topes para medir el recorrido.';
    if (mn != null && mx != null && mx > mn) tv = `Recorrido visto: ${mn} → ${mx} pasos · ${(deg(mx) - deg(mn)).toFixed(1)}° (${sgn(deg(mn))} … ${sgn(deg(mx))})`;
    r.tv.textContent = tv;

    // Aviso (el más importante primero)
    let note = null, nk = '', act = '';
    if (info && (info.lmin > 0 || info.lmax < MAXS)) {
      note = `Los límites de ángulo del propio servo (${info.lmin}–${info.lmax}) recortan el giro: por eso se detiene antes de tiempo.`;
      nk = 'bad'; act = '<button type="button" class="btn small" data-a="unlimit">Restablecer a 0–4095</button>';
    } else if (mn != null && mx != null && mx > mn && (mn <= EDGE || mx >= MAXS - EDGE)) {
      const c = deg((mn + mx) / 2);
      note = `El recorrido toca el paso ${mn <= EDGE ? 0 : MAXS}: el servo no puede cruzarlo y se detendría ahí. Fija el 0 en otra pose, más cerca del centro del recorrido (hoy está a ${sgn(c)} de tu 0).`;
      nk = 'bad';
    } else if (mn != null && mx != null && mx - mn > 28) {
      note = 'El recorrido visto hasta ahora no toca el paso 0 ni el 4095. Lleva la articulación a sus dos topes para confirmarlo.'; nk = 'ok';
    }
    r.note.hidden = !note; r.note.dataset.k = nk;
    if (note) r.note.innerHTML = esc(note) + act;
  }

  /** Líneas para brazo_config.c con lo medido. Solo si hay recorrido visto; lo demás queda como comentario. */
  snippet(joints, cal) {
    if (!cal) return '';
    const f = v => v.toFixed(1) + 'f', out = ['//   id  nombre            min     max    fis_min  fis_max'];
    joints.forEach((j, i) => {
      const mn = cal.min?.[i], mx = cal.max?.[i], ok = mn != null && mx != null && mx - mn > 114;   // > 10°
      if (!ok) { out.push(`// {${j.id}, "${j.name}", ...}   sin medir: lleva la articulación a sus dos topes`); return; }
      const a = deg(mn), b = deg(mx);
      out.push(`    {${j.id}, "${j.name}",`.padEnd(28) + `${f(Math.ceil(a + 3))}, ${f(Math.floor(b - 3))}, ${f(Math.round(a * 10) / 10)}, ${f(Math.round(b * 10) / 10)}},`);
    });
    out.push('// ZERO_TICKS se queda en 2048 en los seis: el cero ya está dentro del servo.');
    return out.join('\n');
  }
}
