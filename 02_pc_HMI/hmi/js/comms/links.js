/** Gemelo local: sigue la orden a la misma velocidad máxima que los servos (60 °/s). Todo es 'sim'. */
export class SimLink {
  constructor(joints, speed) { this.j = joints; this.v = speed; this.pos = joints.map(j => clamp(0, j)); this.target = this.pos.slice(); }
  setLimits(joints) { this.j = joints; this.target = this.target.map((v, i) => clamp(v, joints[i])); }
  setTarget(i, v) { this.target[i] = clamp(v, this.j[i]); }
  setAll(a) { this.target = a.map((v, i) => clamp(v ?? this.pos[i], this.j[i])); this.pos = this.target.slice(); }
  stop() { this.target = this.pos.slice(); }
  step(dt) { const m = this.v * dt; this.pos = this.pos.map((p, i) => { const d = this.target[i] - p; return Math.abs(d) <= m ? this.target[i] : p + Math.sign(d) * m; }); }
}
const clamp = (v, j) => Math.min(j.max, Math.max(j.min, v));

/** Enlace con backend/server.py por WebSocket (JSON, ver PROTOCOLO.md).
 *  Sin backend -> onState(null): la HMI muestra "sin datos". */
export class BackendLink {
  constructor(url, onState, onError) {
    this.url = url; this.onState = onState; this.onError = onError; this.ws = null;
    this.connect();
    setInterval(() => this.send({ t: 'hb' }), 250);   // latido: si falta 1 s con el mando, el backend envía PARO
  }
  connect() {
    let ws;
    try { ws = new WebSocket(this.url); } catch { setTimeout(() => this.connect(), 2000); return; }
    ws.onopen = () => { this.ws = ws; };
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.t === 'state') this.onState(m); else if (m.t === 'error') this.onError(m.msg); };
    ws.onclose = () => { this.ws = null; this.onState(null); setTimeout(() => this.connect(), 1500); };
  }
  send(m) {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m)); return true;
  }
}
