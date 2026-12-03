// Estado de la HMI. `hw` = último estado del backend (null = sin backend: nunca se inventan datos).
export function createStore(initial) {
  let s = initial; const subs = new Set();
  return { get: () => s, subscribe: f => (subs.add(f), () => subs.delete(f)),
           set(p) { s = { ...s, ...p }; subs.forEach(f => f(s)); } };
}

// Exclusión de mando: solo UNA fuente ordena posiciones.
//  sim     -> los sliders mueven solo el gemelo (el robot queda en IDLE, posición retenida).
//  MANUAL  -> la HMI ordena al robot solo si el STM32 CONFIRMA MANUAL + habilitado y ESTA HMI tiene el mando.
//  TELEOP  -> manda el maestro; la HMI nunca ordena.
export function canCommand(s) {
  if (s.mode === 'sim') return true;
  const h = s.hw;
  return s.mode === 'MANUAL' && !!h && h.link.status === 'connected' && h.mcu?.mode === 'MANUAL'
    && h.mcu.armed === true && h.you_own === true;
}
