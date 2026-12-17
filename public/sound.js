// Sonidos sintetizados con Web Audio: sin archivos, livianos y sin problemas de derechos.
// Todo pasa por un bus con compresor (para que nada sature) y un eco (reverb) generado acá mismo.

let ctx = null;
let master = null; // salida general → compresor → parlantes
let reverb = null; // entrada del eco
let noiseBuffer = null;
let muted = false;
try { muted = localStorage.getItem('capiwars:muted') === '1'; } catch { /* sin storage */ }

export const isMuted = () => muted;
export function setMuted(value) {
  muted = value;
  try { localStorage.setItem('capiwars:muted', value ? '1' : '0'); } catch { /* sin storage */ }
  applyAmbient();
}

function audio() {
  if (!ctx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    ctx = new Ctx();

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(comp).connect(ctx.destination);

    // Eco: respuesta de impulso hecha con ruido que se apaga.
    const len = Math.floor(ctx.sampleRate * 1.6);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    reverb = ctx.createGain();
    reverb.gain.value = 0.35;
    reverb.connect(conv).connect(master);

    // Dos segundos de ruido blanco, reutilizable para agua, olas y explosiones.
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/** Los navegadores solo permiten audio después de un toque o clic del usuario. */
export function unlock() {
  if (audio()) applyAmbient();
}

/** Conecta un nodo a la salida, con algo de eco si se pide. */
function out(node, wet = 0) {
  node.connect(master);
  if (wet > 0) {
    const send = ctx.createGain();
    send.gain.value = wet;
    node.connect(send).connect(reverb);
  }
}

function tone(c, start, dur, { freq, to, type = 'sine', gain = 0.2, attack = 0.01, wet = 0, vibrato = 0 }) {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, start + dur);
  if (vibrato) {
    const lfo = c.createOscillator();
    const depth = c.createGain();
    lfo.frequency.value = 5.5;
    depth.gain.value = vibrato;
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(start);
    lfo.stop(start + dur + 0.05);
  }
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(gain, start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g);
  out(g, wet);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

function noise(c, start, dur, { freq = 800, to, type = 'lowpass', q = 1, gain = 0.3, attack = 0.005, wet = 0 }) {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = c.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(freq, start);
  if (to) filter.frequency.exponentialRampToValueAtTime(to, start + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(gain, start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(filter).connect(g);
  out(g, wet);
  src.start(start, Math.random()); // arranca en un punto distinto cada vez: no suena repetido
  src.stop(start + dur + 0.05);
}

/** Burbujitas: tonos cortos que suben, al azar. */
function bubbleSeq(c, start, count, spread, base = 500) {
  for (let i = 0; i < count; i++) {
    const t = start + Math.random() * spread;
    const f = base * (0.7 + Math.random() * 0.9);
    tone(c, t, 0.06 + Math.random() * 0.05, { freq: f, to: f * 1.8, gain: 0.05 + Math.random() * 0.04, wet: 0.2 });
  }
}

const SOUNDS = {
  // cañonazo: golpe grave + estallido + eco
  shoot: (c, t) => {
    tone(c, t, 0.35, { freq: 110, to: 38, gain: 0.55, wet: 0.5 });
    noise(c, t, 0.28, { freq: 1800, to: 200, gain: 0.35, wet: 0.6 });
    noise(c, t, 0.05, { type: 'highpass', freq: 3000, gain: 0.15 });
  },
  // chapuzón: agua que se abre y burbujas
  agua: (c, t) => {
    noise(c, t, 0.7, { type: 'bandpass', freq: 1400, to: 300, q: 0.8, gain: 0.5, attack: 0.02, wet: 0.3 });
    noise(c, t + 0.05, 0.4, { freq: 600, to: 120, gain: 0.2 });
    bubbleSeq(c, t + 0.15, 6, 0.5, 450);
  },
  // explosión con astillas de madera
  tocado: (c, t) => {
    tone(c, t, 0.6, { freq: 90, to: 30, gain: 0.7, wet: 0.4 });
    noise(c, t, 1.0, { freq: 2500, to: 70, gain: 0.6, wet: 0.5 });
    for (let i = 0; i < 9; i++) {
      noise(c, t + 0.05 + Math.random() * 0.45, 0.03, { type: 'bandpass', freq: 1500 + Math.random() * 2500, q: 3, gain: 0.25 });
    }
  },
  // explosión + crujido del casco + se hunde con burbujas
  hundido: (c, t) => {
    SOUNDS.tocado(c, t);
    tone(c, t + 0.4, 1.1, { freq: 140, to: 70, type: 'sawtooth', gain: 0.07, attack: 0.2, vibrato: 6, wet: 0.5 });
    noise(c, t + 0.6, 1.4, { freq: 500, to: 90, gain: 0.25, attack: 0.3, wet: 0.4 });
    bubbleSeq(c, t + 0.7, 14, 1.2, 380);
    tone(c, t + 0.9, 0.9, { freq: 392, to: 196, type: 'triangle', gain: 0.1, wet: 0.5 });
  },
  // campana de barco: parciales inarmónicos que suenan largo, dos golpes
  turno: (c, t) => {
    for (const d of [0, 0.28]) {
      tone(c, t + d, 1.1, { freq: 880, gain: 0.16, wet: 0.4 });
      tone(c, t + d, 0.8, { freq: 880 * 2.76, gain: 0.05, wet: 0.4 });
      tone(c, t + d, 0.5, { freq: 880 * 5.4, gain: 0.02 });
    }
  },
  // fanfarria pirata con acorde final
  victoria: (c, t) => {
    [[392, 0], [523, 0.14], [659, 0.28], [784, 0.42], [659, 0.6], [784, 0.74]]
      .forEach(([f, d]) => tone(c, t + d, 0.22, { freq: f, type: 'square', gain: 0.07, wet: 0.3 }));
    for (const f of [523, 659, 784, 1047]) tone(c, t + 0.92, 1.3, { freq: f, type: 'triangle', gain: 0.1, attack: 0.03, wet: 0.5 });
    tone(c, t + 0.92, 1.3, { freq: 131, gain: 0.2, wet: 0.3 });
  },
  // descenso en menor con un bajo que se hunde
  derrota: (c, t) => {
    [[392, 0], [349, 0.3], [311, 0.6], [262, 0.95]].forEach(([f, d]) =>
      tone(c, t + d, 0.5, { freq: f, type: 'triangle', gain: 0.13, vibrato: 3, wet: 0.5 }));
    tone(c, t, 2.2, { freq: 98, to: 55, type: 'sawtooth', gain: 0.05, attack: 0.3, wet: 0.4 });
    bubbleSeq(c, t + 1.2, 10, 1, 300);
  },
  // al fijar un barco: golpe de madera
  colocar: (c, t) => {
    tone(c, t, 0.08, { freq: 320, to: 180, type: 'triangle', gain: 0.22 });
    noise(c, t, 0.04, { type: 'bandpass', freq: 1800, q: 2, gain: 0.12 });
  },
  error: (c, t) => {
    tone(c, t, 0.12, { freq: 200, type: 'square', gain: 0.05 });
    tone(c, t + 0.12, 0.16, { freq: 150, type: 'square', gain: 0.05 });
  },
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

// ---------- Ambiente: olas de fondo y latido de tensión ----------
// 'off' | 'calm' (olas suaves) | 'tension' (olas + latido grave mientras el rival apunta)
let ambientMode = 'off';
let waves = null;
let heartTimer = null;

/** Pide un ambiente. Solo suena si el audio ya fue habilitado por un toque y no está silenciado. */
export function setAmbient(mode) {
  if (mode === ambientMode) return;
  ambientMode = mode;
  applyAmbient();
}

function applyAmbient() {
  const want = muted || !ctx ? 'off' : ambientMode;
  try {
    if (want === 'off') stopWaves();
    else startWaves(want === 'tension' ? 0.05 : 0.035);
    clearInterval(heartTimer);
    heartTimer = null;
    if (want === 'tension') {
      heartbeat();
      heartTimer = setInterval(heartbeat, 1300);
    }
  } catch { /* el audio nunca debe romper el juego */ }
}

function heartbeat() {
  if (!ctx || muted || ctx.state !== 'running') return;
  const t = ctx.currentTime + 0.02;
  tone(ctx, t, 0.22, { freq: 62, to: 42, gain: 0.32 });
  tone(ctx, t + 0.24, 0.2, { freq: 55, to: 40, gain: 0.22 });
}

function startWaves(level) {
  const c = ctx;
  if (!waves) {
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 450;
    const g = c.createGain();
    g.gain.value = 0;
    // la ola va y viene: un oscilador muy lento mueve el volumen y el filtro
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.13;
    const lfoGain = c.createGain();
    lfoGain.gain.value = 0;
    const lfoFilter = c.createGain();
    lfoFilter.gain.value = 250;
    lfo.connect(lfoGain).connect(g.gain);
    lfo.connect(lfoFilter).connect(filter.frequency);
    src.connect(filter).connect(g).connect(master);
    src.start();
    lfo.start();
    waves = { src, lfo, g, lfoGain };
  }
  const now = c.currentTime;
  waves.g.gain.cancelScheduledValues(now);
  waves.g.gain.setTargetAtTime(level, now, 0.8);
  waves.lfoGain.gain.cancelScheduledValues(now);
  waves.lfoGain.gain.setTargetAtTime(level * 0.7, now, 0.8);
}

function stopWaves() {
  if (!waves) return;
  const w = waves;
  waves = null;
  const now = ctx.currentTime;
  w.g.gain.cancelScheduledValues(now);
  w.lfoGain.gain.cancelScheduledValues(now);
  w.lfoGain.gain.setTargetAtTime(0, now, 0.3);
  w.g.gain.setTargetAtTime(0, now, 0.3);
  w.src.stop(now + 1.5);
  w.lfo.stop(now + 1.5);
}
