/**
 * serial.js — Comunicación USB-Serial con el ESP32 mediante la API Web Serial.
 *
 *  - Selección de puerto: la API no expone el nombre "COMx" a la página.
 *    El navegador muestra el selector nativo (con el nombre COM) en
 *    requestPort(); los puertos ya autorizados se recuperan con getPorts()
 *    y se identifican por VID:PID del puente USB‑UART.
 *  - Lectura: bucle asíncrono con TextDecoder + LineSplitter. Los errores
 *    recuperables (Framing/BufferOverrun/Break) no detienen la lectura;
 *    la desconexión física se detecta por el evento 'disconnect' y por el
 *    cierre del stream.
 *  - El bucle nunca bloquea la interfaz: entrega lotes de líneas con la
 *    marca de tiempo de llegada (performance.now()).
 */
import { PROTOCOL, LineSplitter } from './protocol.js';

/** Puentes USB‑UART habituales en placas ESP32. */
const KNOWN_BRIDGES = {
  '10c4:ea60': 'Silicon Labs CP210x',
  '1a86:7523': 'WCH CH340',
  '1a86:55d4': 'WCH CH9102',
  '1a86:55d3': 'WCH CH343',
  '0403:6001': 'FTDI FT232R',
  '0403:6015': 'FTDI FT231X',
  '303a:1001': 'Espressif USB‑JTAG/Serial',
};

const hex4 = n => (n ?? 0).toString(16).padStart(4, '0');

export function describePort(port) {
  const info = port.getInfo ? port.getInfo() : {};
  if (info.usbVendorId === undefined) return { label: 'Puerto serie (sin datos USB)', vidpid: '' };
  const vidpid = `${hex4(info.usbVendorId)}:${hex4(info.usbProductId)}`;
  const chip = KNOWN_BRIDGES[vidpid] || 'Puente USB‑Serial';
  return { label: `${chip}  [${vidpid.toUpperCase()}]`, vidpid };
}

export class SerialManager {
  /**
   * @param {object} cb
   * @param {(lines:string[], tArrival:number)=>void} cb.onLines
   * @param {(status:'disconnected'|'connecting'|'connected'|'lost'|'error', detail?:string)=>void} cb.onStatus
   */
  constructor(cb) {
    this.cb = cb;
    this.port = null;
    this.reader = null;
    this.keepReading = false;
    this.readLoopDone = null;
    this.splitter = new LineSplitter();
    this.decoder = null;
    this.status = 'disconnected';
    this.stats = { bytes: 0, recoverableErrors: 0 };

    if (SerialManager.supported) {
      navigator.serial.addEventListener('disconnect', ev => {
        if (this.port && ev.target === this.port) this._handleLost('El dispositivo USB fue desconectado.');
      });
    }
  }

  static get supported() { return typeof navigator !== 'undefined' && 'serial' in navigator; }

  /** Puertos que el usuario ya autorizó para este origen (localhost). */
  async authorizedPorts() {
    if (!SerialManager.supported) return [];
    return navigator.serial.getPorts();
  }

  /** Abre el selector nativo del navegador (muestra los nombres COM). */
  async requestPort() {
    try {
      return await navigator.serial.requestPort();
    } catch (e) {
      if (e && e.name === 'NotFoundError') return null; // el usuario canceló
      throw e;
    }
  }

  _setStatus(s, detail) { this.status = s; this.cb.onStatus?.(s, detail); }

  async connect(port) {
    if (this.port) await this.disconnect();
    this._setStatus('connecting');
    try {
      await port.open({
        baudRate: PROTOCOL.baudRate, dataBits: 8, stopBits: 1, parity: 'none',
        flowControl: 'none', bufferSize: 8192,
      });
    } catch (e) {
      const msg = e?.name === 'InvalidStateError'
        ? 'El puerto ya está abierto (¿otra pestaña o el Monitor Serie de Arduino IDE?).'
        : (e?.name === 'NetworkError' ? 'No se pudo abrir el puerto: está en uso por otra aplicación.' : (e?.message || String(e)));
      this._setStatus('error', msg);
      throw new Error(msg);
    }
    // DTR/RTS en reposo: en placas ESP32 con auto‑reset deja EN=1 e IO0=1 (modo normal).
    try { await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* no soportado */ }

    this.port = port;
    this.splitter.reset();
    this.decoder = new TextDecoder('ascii');
    this.stats = { bytes: 0, recoverableErrors: 0 };
    this.keepReading = true;
    this.readLoopDone = this._readLoop();
    this._setStatus('connected');
  }

  async _readLoop() {
    const port = this.port;
    while (this.keepReading && port.readable) {
      this.reader = port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (!value || !value.length) continue;
          this.stats.bytes += value.length;
          const lines = this.splitter.push(this.decoder.decode(value, { stream: true }));
          if (lines.length) this.cb.onLines(lines, performance.now());
        }
      } catch (e) {
        // Framing/BufferOverrun/Break/Parity son recuperables: se reabre el reader.
        // NetworkError (dispositivo perdido) deja port.readable = null y sale del bucle.
        this.stats.recoverableErrors++;
        this.splitter.reset();
      } finally {
        try { this.reader.releaseLock(); } catch { /* ya liberado */ }
        this.reader = null;
      }
    }
    if (this.keepReading && this.port === port) {
      // El stream terminó sin que el usuario desconectara.
      this._handleLost('Se perdió la comunicación con el puerto.');
    }
  }

  async _handleLost(detail) {
    if (!this.port) return;
    this.keepReading = false;
    const port = this.port;
    this.port = null;
    try { await this.reader?.cancel(); } catch { /* */ }
    try { await this.readLoopDone; } catch { /* */ }
    try { await port.close(); } catch { /* ya cerrado */ }
    this._setStatus('lost', detail);
  }

  async disconnect() {
    if (!this.port) { this._setStatus('disconnected'); return; }
    this.keepReading = false;
    const port = this.port;
    this.port = null;
    try { await this.reader?.cancel(); } catch { /* */ }
    try { await this.readLoopDone; } catch { /* */ }
    try { await port.close(); } catch { /* */ }
    this._setStatus('disconnected');
  }
}
