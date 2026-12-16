// Sonidos sintetizados con Web Audio: sin archivos, livianos y sin problemas de derechos.

let ctx = null;
let noiseBuffer = null;
let muted = false;
try { muted = localStorage.getItem('capiwars:muted') === '1'; } catch { /* sin storage */ }

export const isMuted = () => muted;
export function setMuted(value) {
  muted = value;
  try { localStorage.setItem('capiwars:muted', value ? '1' : '0'); } catch { /* sin storage */ }
}

function audio() {
  if (!ctx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    ctx = new Ctx();
    // Un segundo de ruido blanco, reutilizable para agua y explosiones.
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/** Los navegadores solo permiten audio después de un toque o clic del usuario. */
export function unlock() {
  audio();
}

function tone(c, start, dur, { freq, to, type = 'sine', gain = 0.2 }) {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, start + dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(gain, start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g).connect(c.destination);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

function noise(c, start, dur, { freq = 800, to, type = 'lowpass', gain = 0.3 }) {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = c.createBiquadFilter();
  filter.type = type;
  filter.frequency.setValueAtTime(freq, start);
  if (to) filter.frequency.exponentialRampToValueAtTime(to, start + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(gain, start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(filter).connect(g).connect(c.destination);
  src.start(start);
  src.stop(start + dur + 0.02);
}

const SOUNDS = {
  // cañonazo corto al disparar
  shoot: (c, t) => {
    noise(c, t, 0.15, { type: 'highpass', freq: 1500, gain: 0.12 });
    tone(c, t, 0.12, { freq: 500, to: 120, type: 'square', gain: 0.05 });
  },
  // chapuzón
  agua: (c, t) => {
    noise(c, t, 0.55, { freq: 900, to: 150, gain: 0.28 });
    tone(c, t, 0.25, { freq: 320, to: 140, gain: 0.08 });
  },
  // explosión
  tocado: (c, t) => {
    noise(c, t, 0.7, { freq: 2000, to: 80, gain: 0.55 });
    tone(c, t, 0.45, { freq: 130, to: 40, gain: 0.5 });
  },
  // explosión + barco que se hunde
  hundido: (c, t) => {
    SOUNDS.tocado(c, t);
    tone(c, t + 0.35, 0.5, { freq: 440, to: 200, type: 'triangle', gain: 0.15 });
    tone(c, t + 0.75, 0.7, { freq: 330, to: 110, type: 'triangle', gain: 0.15 });
  },
  // campanita de "te toca"
  turno: (c, t) => {
    tone(c, t, 0.14, { freq: 660, type: 'triangle', gain: 0.18 });
    tone(c, t + 0.13, 0.25, { freq: 990, type: 'triangle', gain: 0.18 });
  },
  victoria: (c, t) => {
    [523, 659, 784, 1047].forEach((f, i) => tone(c, t + i * 0.13, 0.3, { freq: f, type: 'triangle', gain: 0.18 }));
  },
  derrota: (c, t) => {
    [392, 330, 262, 196].forEach((f, i) => tone(c, t + i * 0.22, 0.35, { freq: f, gain: 0.16 }));
  },
  // al fijar un barco
  colocar: (c, t) => tone(c, t, 0.07, { freq: 700, to: 900, type: 'square', gain: 0.04 }),
  error: (c, t) => tone(c, t, 0.18, { freq: 180, type: 'square', gain: 0.05 }),
};

export function play(name, delayMs = 0) {
  if (muted) return;
  const c = audio();
  const fn = SOUNDS[name];
  if (!c || !fn) return;
  try {
    fn(c, c.currentTime + delayMs / 1000);
  } catch { /* el audio nunca debe romper el juego */ }
}
