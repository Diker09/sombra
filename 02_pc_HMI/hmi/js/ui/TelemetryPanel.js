const n = (v, d = 0) => (v == null ? '—' : (+v).toFixed(d));

/** Tarjetas por servo con lo que REALMENTE reporta el STM32: posición, voltaje, temperatura y corriente. */
export class TelemetryPanel {
  constructor(host, tempMax) { this.host = host; this.tempMax = tempMax; this.cards = []; this.sig = ''; }

  update(h) {
    if (!h) { this.sig = ''; this.host.innerHTML = '<p class="empty">Sin conexión con el backend: no hay datos de los servos.</p>'; return; }
    const sig = h.joints.map(j => j.id + j.name).join();
    if (sig !== this.sig) {
      this.sig = sig; this.host.textContent = '';
      this.cards = h.joints.map(j => {
        const el = document.createElement('article'); el.className = 'servo';
        el.innerHTML = `<header><span class="jid">ID ${j.id}</span><b>${j.name}</b><span class="led" aria-hidden="true"></span></header>
          <div class="pos"><span class="big">—</span><span class="ticks"></span></div>
          <dl><div><dt>Voltaje</dt><dd class="v">—</dd></div>
              <div><dt>Temp.</dt><dd class="t">—</dd><div class="meter" title="Límite ${this.tempMax} °C"><i></i></div></div>
              <div><dt>Corriente</dt><dd class="c">—</dd></div></dl>
          <footer>—</footer>`;
        this.host.append(el);
        const q = s => el.querySelector(s);
        return { el, big: q('.big'), ticks: q('.ticks'), v: q('.v'), t: q('.t'), c: q('.c'), m: q('.meter'), foot: q('footer') };
      });
    }
    this.cards.forEach((c, i) => {
      const s = h.servos[i], conn = h.link.status === 'connected';
      if (!s || !conn) { c.el.dataset.k = ''; c.big.textContent = '—'; c.ticks.textContent = ''; c.v.textContent = c.t.textContent = c.c.textContent = '—';
        c.m.firstChild.style.width = '0'; c.foot.textContent = conn ? 'esperando datos…' : 'sin enlace'; return; }
      if (!s.ok) { c.el.dataset.k = 'off'; c.big.textContent = '—'; c.ticks.textContent = ''; c.v.textContent = c.t.textContent = c.c.textContent = '—';
        c.m.firstChild.style.width = '0'; c.foot.textContent = 'el servo no responde'; return; }
      const old = s.age > 1.5;
      c.el.dataset.k = old ? 'old' : 'ok';
      c.big.textContent = s.deg == null ? '—' : s.deg.toFixed(1) + '°';
      c.ticks.textContent = s.ticks == null ? '' : s.ticks + ' pasos';
      c.v.innerHTML = `${n(s.volt, 1)} <small>V</small>`;
      c.t.innerHTML = `${n(s.temp)} <small>°C</small>`;
      c.c.innerHTML = `${n(s.curr)} <small>mA</small>`;
      const tp = s.temp == null ? 0 : Math.min(100, (s.temp / this.tempMax) * 100);
      c.m.firstChild.style.width = tp + '%'; c.m.dataset.k = tp >= 100 ? 'bad' : tp >= 80 ? 'warn' : '';
      c.foot.textContent = old ? `dato viejo · hace ${s.age.toFixed(1)} s` : `actualizado hace ${s.age.toFixed(1)} s`;
    });
  }
}
