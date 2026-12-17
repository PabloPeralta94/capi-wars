// Efectos de partículas en un canvas que cubre la pantalla (no recibe toques).
// Solo dibuja mientras hay partículas vivas; si el usuario pidió "reducir movimiento", no hace nada.

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const MAX_PARTICLES = 700;

let canvas = null;
let g = null;
let dpr = 1;
let parts = [];
let raf = 0;
let last = 0;

function ensureCanvas() {
  if (canvas) return true;
  canvas = document.createElement('canvas');
  canvas.className = 'fx-layer';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  g = canvas.getContext('2d');
  if (!g) return false;
  resize();
  addEventListener('resize', resize);
  return true;
}

function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
}

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function add(p) {
  if (parts.length >= MAX_PARTICLES) return;
  parts.push({ vx: 0, vy: 0, gravity: 0, drag: 0, size: 3, grow: 0, rot: 0, spin: 0, age: 0, alpha: 1, ...p });
}

function start() {
  if (!raf) {
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
}

function tick(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, innerWidth, innerHeight);

  parts = parts.filter((p) => (p.age += dt) < p.life);
  for (const p of parts) {
    p.vx *= 1 - p.drag * dt;
    p.vy = p.vy * (1 - p.drag * dt) + p.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.spin * dt;
    p.size = Math.max(0, p.size + p.grow * dt);
    draw(p, p.age / p.life);
  }
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;

  if (parts.length) raf = requestAnimationFrame(tick);
  else {
    raf = 0;
    g.clearRect(0, 0, innerWidth, innerHeight);
  }
}

function draw(p, t) {
  // confeti y monedas mantienen el color y se desvanecen solo al final; el resto, de a poco
  const fade = p.alpha * (p.kind === 'confetti' || p.kind === 'coin' ? Math.min(1, (1 - t) / 0.25) : 1 - t);
  g.globalAlpha = Math.max(0, fade);
  switch (p.kind) {
    case 'spark': {
      // chispa: línea brillante en la dirección del movimiento
      g.globalCompositeOperation = 'lighter';
      g.strokeStyle = p.color;
      g.lineWidth = p.size;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
      g.stroke();
      break;
    }
    case 'flash': {
      g.globalCompositeOperation = 'lighter';
      const r = p.size * (0.4 + t * 1.2);
      const grd = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      grd.addColorStop(0, 'rgba(255,240,200,1)');
      grd.addColorStop(0.4, 'rgba(255,150,40,.8)');
      grd.addColorStop(1, 'rgba(255,80,20,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case 'ring': {
      g.globalCompositeOperation = 'source-over';
      g.strokeStyle = p.color;
      g.lineWidth = Math.max(0.5, p.width * (1 - t));
      g.beginPath();
      g.ellipse(p.x, p.y, p.size, p.size * (p.squash ?? 1), 0, 0, Math.PI * 2);
      g.stroke();
      break;
    }
    case 'smoke':
    case 'drop': {
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = p.color;
      g.beginPath();
      g.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case 'bubble': {
      g.globalCompositeOperation = 'source-over';
      g.strokeStyle = p.color;
      g.lineWidth = 1.2;
      const wobble = Math.sin(p.age * 9 + p.seed) * 3;
      g.beginPath();
      g.arc(p.x + wobble, p.y, p.size, 0, Math.PI * 2);
      g.stroke();
      break;
    }
    case 'confetti': {
      g.globalCompositeOperation = 'source-over';
      g.save();
      g.translate(p.x + Math.sin(p.age * 3 + p.seed) * 12, p.y);
      g.rotate(p.rot);
      g.scale(1, Math.cos(p.age * 6 + p.seed)); // da vueltas
      g.fillStyle = p.color;
      g.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      g.restore();
      break;
    }
    case 'coin': {
      g.globalCompositeOperation = 'source-over';
      g.save();
      g.translate(p.x, p.y);
      g.scale(Math.abs(Math.cos(p.age * 5 + p.seed)) + 0.08, 1); // moneda girando
      g.fillStyle = '#f2c14e';
      g.strokeStyle = '#a8761a';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(0, 0, p.size, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.restore();
      break;
    }
  }
}

function ready() {
  return !reduceMotion.matches && ensureCanvas();
}

/** Centro y escala de un elemento (una casilla) en coordenadas de pantalla. */
function anchor(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, s: Math.max(r.width / 30, 0.55) };
}

const FIRE = ['#fff3c4', '#ffd166', '#ff9f1c', '#ff6b35', '#e63946'];
const WATER = ['#e8f8ff', '#bde8f5', '#7cc6de', '#4aa3c3'];

/** Explosión: destello, chispas, brasas y humo. */
export function explosion(el, big = false) {
  if (!ready() || !el) return;
  const { x, y, s } = anchor(el);
  const k = big ? 1.5 : 1;
  add({ kind: 'flash', x, y, size: 34 * s * k, life: 0.35 });
  add({ kind: 'ring', x, y, size: 6 * s, grow: 160 * s * k, width: 3, color: 'rgba(255,180,80,.9)', life: 0.45 });
  for (let i = 0; i < 26 * k; i++) {
    const a = rand(0, Math.PI * 2);
    const v = rand(90, 280) * s * k;
    add({
      kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60 * s,
      gravity: 380 * s, drag: 1.5, size: rand(1.2, 2.6) * s, color: pick(FIRE), life: rand(0.35, 0.8),
    });
  }
  for (let i = 0; i < 10 * k; i++) {
    add({
      kind: 'smoke', x: x + rand(-6, 6) * s, y: y + rand(-6, 6) * s,
      vx: rand(-25, 25) * s, vy: rand(-55, -20) * s, drag: 0.8,
      size: rand(4, 8) * s, grow: rand(10, 22) * s, alpha: 0.45,
      color: pick(['#3b3b3b', '#555', '#6b6258', '#2d2a28']), life: rand(0.9, 1.6),
    });
  }
  start();
}

/** Salpicadura: anillo de agua y gotas que suben y caen. */
export function splash(el) {
  if (!ready() || !el) return;
  const { x, y, s } = anchor(el);
  add({ kind: 'ring', x, y, size: 4 * s, grow: 70 * s, width: 2.5, squash: 0.55, color: 'rgba(220,245,255,.9)', life: 0.6 });
  add({ kind: 'ring', x, y, size: 2 * s, grow: 45 * s, width: 2, squash: 0.55, color: 'rgba(160,220,240,.8)', life: 0.75 });
  for (let i = 0; i < 18; i++) {
    const a = rand(-Math.PI * 0.85, -Math.PI * 0.15); // hacia arriba
    const v = rand(90, 230) * s;
    add({
      kind: 'drop', x: x + rand(-4, 4) * s, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      gravity: 650 * s, size: rand(1.2, 2.8) * s, color: pick(WATER), life: rand(0.45, 0.8),
    });
  }
  start();
}

/** Burbujas que suben: barco que se hunde. */
export function bubbles(el, count = 8) {
  if (!ready() || !el) return;
  const { x, y, s } = anchor(el);
  for (let i = 0; i < count; i++) {
    add({
      kind: 'bubble', x: x + rand(-8, 8) * s, y: y + rand(0, 6) * s,
      vy: rand(-55, -25) * s, size: rand(1.5, 4) * s, seed: rand(0, 6),
      color: 'rgba(200,240,255,.85)', life: rand(1, 1.9),
    });
  }
  start();
}

/** Barco hundido: explosiones en cadena por cada casilla y burbujas. */
export function sink(cells) {
  cells.forEach((el, i) => {
    setTimeout(() => {
      explosion(el, i === 0);
      bubbles(el, 6);
    }, i * 110);
  });
}

/** Victoria: confeti y monedas de oro que caen desde arriba. */
export function celebrate() {
  if (!ready()) return;
  const colors = ['#f2c14e', '#4fb3bf', '#e63946', '#ffffff', '#8ac926', '#ff9f1c'];
  const w = innerWidth;
  for (let i = 0; i < 140; i++) {
    add({
      kind: 'confetti', x: rand(0, w), y: rand(-innerHeight * 0.6, -10),
      vy: rand(150, 260), drag: 0.2, gravity: 30, spin: rand(-6, 6), rot: rand(0, 6),
      size: rand(7, 12), seed: rand(0, 6), color: pick(colors), life: rand(3, 4.5),
    });
  }
  for (let i = 0; i < 26; i++) {
    add({
      kind: 'coin', x: rand(0, w), y: rand(-innerHeight * 0.5, -10),
      vy: rand(140, 260), gravity: 120, size: rand(6, 9), seed: rand(0, 6), life: rand(2.6, 3.6),
    });
  }
  start();
}
