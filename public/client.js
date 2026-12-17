/* global io */
// Cliente de Capi Wars. El servidor es la autoridad: acá solo se dibuja y se envían intenciones.
import { play, unlock, isMuted, setMuted, setAmbient } from './sound.js';
import { explosion, splash, sink, bubbles, celebrate } from './fx.js';

const socket = io();
const $ = (sel) => document.querySelector(sel);
const COLS = 'ABCDEFGHIJ';

let view = null; // última vista recibida del servidor
let roomId = null;
let pending = false; // evita doble disparo mientras esperamos respuesta
const placement = { ships: [], selected: null, dir: 'h', hover: null };

// Celular: qué tablero se muestra ('enemy' | 'mine') y cómo se tocó la pantalla.
let mobileView = 'enemy';
let viewTimer = null;
let lastPointer = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
let aim = null; // celda apuntada en táctil (primer toque apunta, segundo dispara)
document.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType || 'mouse'; unlock(); }, true);
const isMobile = () => matchMedia('(max-width: 899px)').matches;

let bannerTimer;
let bannerDelayTimer;
let flashTimer;
/** Te dispararon: parpadea tu flota y destellan los bordes de la pantalla. result: agua | tocado | hundido */
function flashMine(result) {
  const hit = result !== 'agua';
  const el = $('.board-wrap.mine');
  const vig = $('#vignette');
  const vigCls = result === 'hundido' ? 'sunk' : hit ? 'hit' : 'miss';
  el.classList.remove('flash-hit', 'flash-miss');
  vig.classList.remove('hit', 'sunk', 'miss', 'danger');
  void el.offsetWidth; // reinicia las animaciones
  el.classList.add(hit ? 'flash-hit' : 'flash-miss');
  vig.classList.add(vigCls);
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.classList.remove('flash-hit', 'flash-miss');
    vig.classList.remove('hit', 'sunk', 'miss');
    syncDanger();
  }, result === 'hundido' ? 1600 : 1000);
}
/** Resplandor rojo de fondo mientras el rival tiene el turno (si no hay un destello en curso). */
function syncDanger() {
  const vig = $('#vignette');
  const danger = view?.phase === 'battle' && !view.yourTurn;
  if (/\b(hit|sunk|miss)\b/.test(vig.className)) return;
  vig.classList.toggle('danger', !!danger);
}
function hideBanner() {
  clearTimeout(bannerDelayTimer);
  clearTimeout(bannerTimer);
  $('#turn-banner').classList.remove('show');
}
function banner(text, bad = false, delay = 0) {
  clearTimeout(bannerDelayTimer); // un aviso nuevo reemplaza a uno pendiente
  bannerDelayTimer = setTimeout(() => {
    const el = $('#turn-banner');
    el.querySelector('span').textContent = text;
    el.classList.remove('show', 'bad');
    void el.offsetWidth; // reinicia la animación
    el.classList.toggle('bad', bad);
    el.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => el.classList.remove('show'), 1500);
  }, delay);
}
const isTouch = () => lastPointer === 'touch' || lastPointer === 'pen';
const vibrate = (ms) => { try { navigator.vibrate?.(ms); } catch { /* no soportado */ } };

/** Cambia el tablero grande. Una llamada nueva cancela cualquier cambio pendiente. */
function switchView(next, delay = 0) {
  clearTimeout(viewTimer);
  viewTimer = null;
  if (delay <= 0) {
    mobileView = next;
    render();
    return;
  }
  viewTimer = setTimeout(() => {
    viewTimer = null;
    mobileView = next;
    render();
  }, delay);
}

// ---------- utilidades ----------
// El token se guarda por pestaña (sessionStorage) y también en el navegador (localStorage),
// para poder volver a la partida aunque se cierre la pestaña. Si dos pestañas comparten token,
// el servidor las separa en dos jugadores mientras haya lugar.
const store = (k, v) => {
  try { sessionStorage.setItem(k, v); } catch { /* sin storage */ }
  try { localStorage.setItem(k, v); } catch { /* sin storage */ }
};
const load = (k) => {
  try { const s = sessionStorage.getItem(k); if (s) return s; } catch { /* sin storage */ }
  try { return localStorage.getItem(k); } catch { return null; }
};
const coord = (x, y) => `${COLS[x]}${y + 1}`;
const fleet = () => view?.fleet ?? [];
const size = () => view?.size ?? 10;
const lenOf = (id) => fleet().find((f) => f.id === id)?.len ?? 0;
const nameOf = (id) => fleet().find((f) => f.id === id)?.name ?? id;

function cellsOf(ship) {
  const out = [];
  for (let i = 0; i < lenOf(ship.id); i++) out.push(ship.dir === 'h' ? [ship.x + i, ship.y] : [ship.x, ship.y + i]);
  return out;
}

function canPlace(ship, others) {
  const taken = new Set(others.filter((s) => s.id !== ship.id).flatMap(cellsOf).map(([x, y]) => `${x},${y}`));
  return cellsOf(ship).every(([x, y]) => x >= 0 && y >= 0 && x < size() && y < size() && !taken.has(`${x},${y}`));
}

function randomFleet() {
  for (;;) {
    const ships = [];
    let ok = true;
    for (const def of fleet()) {
      let placed = false;
      for (let i = 0; i < 200 && !placed; i++) {
        const dir = Math.random() < 0.5 ? 'h' : 'v';
        const ship = {
          id: def.id,
          dir,
          x: Math.floor(Math.random() * (dir === 'h' ? size() - def.len + 1 : size())),
          y: Math.floor(Math.random() * (dir === 'v' ? size() - def.len + 1 : size())),
        };
        if (canPlace(ship, ships)) { ships.push(ship); placed = true; }
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return ships;
  }
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
}

// ---------- salas ----------
function enterRoom(res) {
  roomId = res.roomId;
  store(`capiwars:${roomId}`, res.token);
  history.replaceState(null, '', `?sala=${roomId}`);
  $('#home').hidden = true;
  $('#game').hidden = false;
}

function showHome(error = '') {
  $('#vignette').className = 'vignette';
  setAmbient('off');
  roomId = null;
  view = null;
  history.replaceState(null, '', location.pathname);
  $('#game').hidden = true;
  $('#home').hidden = false;
  $('#home-error').textContent = error;
}

function join(id) {
  const code = id.trim().toUpperCase();
  socket.emit('room:join', { roomId: code, token: load(`capiwars:${code}`) }, (res) => {
    if (!res.ok) return showHome(res.error);
    enterRoom(res);
  });
}

$('#btn-create').addEventListener('click', () => {
  socket.emit('room:create', {}, (res) => (res.ok ? enterRoom(res) : showHome(res.error)));
});

$('#join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('#join-code').value;
  if (code.trim()) join(code);
});

$('#btn-copy').addEventListener('click', async () => {
  const link = `${location.origin}${location.pathname}?sala=${roomId}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('¡Link copiado! Mandáselo a tu rival.');
  } catch {
    toast(link);
  }
});

const initialRoom = new URLSearchParams(location.search).get('sala');
socket.on('connect', () => {
  // Primera conexión o reconexión: volvemos a la sala con nuestro token.
  if (roomId) join(roomId);
  else if (initialRoom) join(initialRoom);
});
socket.on('disconnect', () => {
  if (roomId) toast('Se cortó la conexión. Reconectando…');
});
socket.on('kicked', ({ reason } = {}) => {
  showHome(reason ?? 'Abriste esta partida en otro lado.');
});

socket.on('state', (next) => {
  const prev = view;
  view = next;
  // Arranca una revancha: limpiamos la ubicación local.
  if (prev && prev.phase !== 'placing' && next.phase === 'placing') {
    placement.ships = [];
    placement.selected = null;
  }
  if (next.phase === 'placing' && !next.you.ready && !placement.selected) {
    placement.selected = nextUnplaced();
  }

  // Sonido del resultado de cada disparo nuevo (propio o del rival).
  const shots = (v) => (v ? v.you.shotsReceived.length + v.enemy.shots.length : 0);
  const newShot = prev && next.lastShot && shots(next) > shots(prev);
  if (newShot) {
    play(next.lastShot.result);
    if (next.lastShot.by === 'opponent' && next.lastShot.result !== 'agua') vibrate([120, 60, 120]);
  }

  // Cambio de turno. En celular el tablero enemigo queda siempre grande y tu flota chica
  // (que se intercambiaran solos confundía). Si agrandaste tu flota a mano, al volver tu turno
  // se agranda de nuevo el enemigo, que es donde tenés que tocar.
  const turnChanged = !prev || prev.phase !== next.phase || prev.yourTurn !== next.yourTurn;
  if (next.phase === 'battle' && turnChanged) {
    const firstTurn = prev?.phase !== 'battle';
    if (next.yourTurn) {
      switchView('enemy');
      if (prev) {
        banner(firstTurn ? '¡Empezás vos!' : '¡TU TURNO!');
        play('turno', firstTurn ? 0 : 250);
        vibrate(60);
      }
    } else {
      hideBanner(); // si quedaba un "¡TU TURNO!" en pantalla, ya no corresponde
    }
  }
  // Te dispararon: tu flota (aunque esté chica) parpadea para que lo notes.
  if (newShot && next.lastShot.by === 'opponent') flashMine(next.lastShot.result);
  if (next.phase === 'over' && prev?.phase === 'battle') {
    const won = next.winner === 'you';
    switchView('enemy');
    banner(won ? '🏆 ¡Victoria!' : '⚓ Derrota', !won, 900);
    play(won ? 'victoria' : 'derrota', 900);
  }

  // Casillas ya hundidas antes de este estado, para saber cuáles se hundieron recién.
  const shotBoard = newShot ? (next.lastShot.by === 'you' ? $('#enemy-board') : $('#my-board')) : null;
  const sunkBefore = shotBoard ? new Set([...shotBoard.querySelectorAll('.cell.sunk')]) : null;

  pending = false;
  aim = null;
  render();

  // Efectos visuales del disparo (después de dibujar, para ubicarlos sobre la casilla).
  if (newShot) {
    const { x, y, result } = next.lastShot;
    const cell = cellEl(shotBoard, x, y);
    if (result === 'agua') splash(cell);
    else if (result === 'tocado') explosion(cell);
    else sink([cell, ...[...shotBoard.querySelectorAll('.cell.sunk')].filter((c) => c !== cell && !sunkBefore.has(c))]);
  }
  if (next.phase === 'over' && prev?.phase === 'battle') {
    if (next.winner === 'you') setTimeout(celebrate, 900);
    else {
      // tu flota se va a pique: burbujas sobre los barcos
      $('#my-board').querySelectorAll('.cell.sunk').forEach((c, i) => {
        if (i % 2 === 0) setTimeout(() => bubbles(c, 4), 900 + i * 40);
      });
    }
  }
});

// ---------- ubicación de barcos ----------
function nextUnplaced() {
  return fleet().find((f) => !placement.ships.some((s) => s.id === f.id))?.id ?? null;
}

function isPlacing() {
  return view?.phase === 'placing' && !view.you.ready;
}

function rotate() {
  placement.dir = placement.dir === 'h' ? 'v' : 'h';
  render();
}

function onMyBoardClick(x, y) {
  if (!isPlacing()) return;
  const existing = placement.ships.find((s) => cellsOf(s).some(([cx, cy]) => cx === x && cy === y));
  if (existing) {
    // levantar un barco ya puesto para moverlo
    placement.ships = placement.ships.filter((s) => s !== existing);
    placement.selected = existing.id;
    placement.dir = existing.dir;
    return render();
  }
  if (!placement.selected) return;
  // En pantalla táctil no hay "hover": el primer toque muestra la vista previa y el segundo confirma.
  if (isTouch() && (placement.hover?.x !== x || placement.hover?.y !== y)) {
    placement.hover = { x, y };
    return render();
  }
  const ship = { id: placement.selected, x, y, dir: placement.dir };
  if (!canPlace(ship, placement.ships)) {
    play('error');
    return toast('No entra ahí. Probá otra casilla o rotalo.');
  }
  play('colocar');
  placement.ships = [...placement.ships.filter((s) => s.id !== ship.id), ship];
  placement.selected = nextUnplaced();
  placement.hover = null;
  render();
}

$('#btn-rotate').addEventListener('click', rotate);
$('#btn-random').addEventListener('click', () => {
  placement.ships = randomFleet();
  placement.selected = null;
  render();
});
$('#btn-clear').addEventListener('click', () => {
  placement.ships = [];
  placement.selected = nextUnplaced();
  render();
});
$('#btn-ready').addEventListener('click', () => {
  socket.emit('ships:place', { ships: placement.ships }, (res) => {
    if (!res.ok) toast(res.error);
  });
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'r' || e.key === 'R') && isPlacing() && e.target.tagName !== 'INPUT') rotate();
});

// ---------- batalla ----------
function onEnemyClick(x, y) {
  if (!view || view.phase !== 'battle' || !view.yourTurn || pending) return;
  if (view.enemy.shots.some((s) => s.x === x && s.y === y)) return;
  if (isTouch() && (aim?.x !== x || aim?.y !== y)) {
    aim = { x, y };
    return render();
  }
  aim = null;
  pending = true;
  play('shoot');
  socket.emit('shot:fire', { x, y }, (res) => {
    if (!res.ok) {
      pending = false;
      toast(res.error);
    }
  });
}

$('#btn-rematch').addEventListener('click', () => {
  socket.emit('game:rematch', {}, (res) => {
    if (!res.ok) toast(res.error);
  });
});

// ---------- dibujo ----------
function buildBoard(el, onClick, onHover) {
  el.innerHTML = '';
  el.appendChild(Object.assign(document.createElement('span'), { className: 'label' }));
  for (let x = 0; x < size(); x++) {
    el.appendChild(Object.assign(document.createElement('span'), { className: 'label', textContent: COLS[x] }));
  }
  for (let y = 0; y < size(); y++) {
    el.appendChild(Object.assign(document.createElement('span'), { className: 'label', textContent: String(y + 1) }));
    for (let x = 0; x < size(); x++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cell';
      b.dataset.x = x;
      b.dataset.y = y;
      b.setAttribute('aria-label', coord(x, y));
      b.addEventListener('click', () => onClick(x, y));
      if (onHover) {
        // Solo mouse: en táctil el "hover" lo maneja el doble toque.
        b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') onHover({ x, y }); });
      }
      el.appendChild(b);
    }
  }
  if (onHover) el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') onHover(null); });
}

function cellEl(board, x, y) {
  return board.querySelector(`.cell[data-x="${x}"][data-y="${y}"]`);
}

function paintShips(board, ships, extraClass = 'ship') {
  for (const s of ships) {
    const cells = cellsOf(s);
    cells.forEach(([x, y], i) => {
      const c = cellEl(board, x, y);
      if (!c) return;
      c.classList.add(extraClass);
      if (extraClass === 'ship' && cells.length > 1) {
        if (i === 0) c.classList.add(`bow-${s.dir}`);
        if (i === cells.length - 1) c.classList.add(`stern-${s.dir}`);
      }
    });
  }
}

function resetCells(board) {
  board.querySelectorAll('.cell').forEach((c) => { c.className = 'cell'; });
}

function renderMyBoard() {
  const board = $('#my-board');
  resetCells(board);
  board.classList.toggle('placing', isPlacing());
  const ships = isPlacing() ? placement.ships : view.you.ships;
  paintShips(board, ships);

  const hits = new Set();
  for (const s of view.you.shotsReceived) {
    const c = cellEl(board, s.x, s.y);
    c?.classList.add(s.hit ? 'hit' : 'miss');
    if (s.hit) hits.add(`${s.x},${s.y}`);
  }
  // barcos propios hundidos
  for (const s of view.you.ships) {
    const cells = cellsOf(s);
    if (cells.every(([x, y]) => hits.has(`${x},${y}`))) {
      cells.forEach(([x, y]) => cellEl(board, x, y)?.classList.replace('hit', 'sunk'));
    }
  }
  if (view.lastShot?.by === 'opponent') cellEl(board, view.lastShot.x, view.lastShot.y)?.classList.add('last');

  // vista previa del barco seleccionado
  if (isPlacing() && placement.selected && placement.hover) {
    const ship = { id: placement.selected, ...placement.hover, dir: placement.dir };
    const ok = canPlace(ship, placement.ships);
    for (const [x, y] of cellsOf(ship)) cellEl(board, x, y)?.classList.add(ok ? 'preview-ok' : 'preview-bad');
  }
}

function renderEnemyBoard() {
  const board = $('#enemy-board');
  resetCells(board);
  const canFire = view.phase === 'battle' && view.yourTurn && !pending;
  board.classList.toggle('can-fire', canFire);

  paintShips(board, view.enemy.revealed, 'revealed');
  const shot = new Set();
  for (const s of view.enemy.shots) {
    shot.add(`${s.x},${s.y}`);
    cellEl(board, s.x, s.y)?.classList.add(s.hit ? 'hit' : 'miss');
  }
  for (const s of view.enemy.sunk) {
    cellsOf(s).forEach(([x, y]) => {
      const c = cellEl(board, x, y);
      c?.classList.remove('hit', 'revealed');
      c?.classList.add('sunk');
    });
  }
  board.querySelectorAll('.cell').forEach((c) => {
    if (!shot.has(`${c.dataset.x},${c.dataset.y}`)) c.classList.add('free');
  });
  if (view.lastShot?.by === 'you') cellEl(board, view.lastShot.x, view.lastShot.y)?.classList.add('last');
  if (aim && canFire) cellEl(board, aim.x, aim.y)?.classList.add('aim');
}

function renderFleetPanel() {
  const list = $('#fleet-list');
  list.innerHTML = '';
  for (const def of fleet()) {
    const placed = placement.ships.some((s) => s.id === def.id);
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = [placement.selected === def.id ? 'selected' : '', placed ? 'placed' : ''].join(' ');
    const short = def.name.split(' ')[0];
    b.innerHTML = `<span><span class="full">${placed ? '✓ ' : ''}${def.name}</span><span class="short">${short}</span></span>` +
      `<span class="pips">${'<i></i>'.repeat(def.len)}</span>`;
    b.addEventListener('click', () => {
      if (placed) placement.ships = placement.ships.filter((s) => s.id !== def.id);
      placement.selected = def.id;
      render();
    });
    li.appendChild(b);
    list.appendChild(li);
  }
  $('#btn-ready').disabled = placement.ships.length !== fleet().length;
  $('#btn-rotate').textContent = placement.dir === 'h' ? '↻ Horizontal' : '↻ Vertical';
}

function statusText() {
  const opp = view.opponent;
  if (opp && !opp.connected && view.phase !== 'over') {
    return { text: 'Tu rival se desconectó. Esperando que vuelva…', cls: 'warn' };
  }
  if (view.phase === 'placing') {
    if (!view.you.ready) {
      const how = isTouch() ? 'Tocá una casilla para ver el barco y otra vez para fijarlo.' : 'Ubicá tu flota en el tablero.';
      return { text: how + (opp ? '' : ' Mandale el link a tu rival.') };
    }
    if (!opp) return { text: 'Flota lista. Falta que se una un rival: copiá el link y mandáselo.' };
    return { text: 'Flota lista. Esperando que tu rival ubique sus barcos…' };
  }
  if (view.phase === 'battle') {
    return view.yourTurn
      ? {
          text: isTouch()
            ? (aim ? `🎯 Apuntando a ${coord(aim.x, aim.y)}: tocá de nuevo para disparar.` : '🎯 ¡TU TURNO! Tocá una casilla para apuntar.')
            : '🎯 ¡TU TURNO! Disparale a las aguas enemigas.',
          cls: 'your-turn',
        }
      : { text: '⚠️ El rival está apuntando a tu flota…', cls: 'their-turn' };
  }
  return view.winner === 'you'
    ? { text: '🏆 ¡Victoria! Hundiste toda la flota enemiga.' }
    : { text: '⚓ Derrota… tu flota descansa en el fondo del río.' };
}

function lastShotText() {
  const s = view.lastShot;
  if (!s) return '';
  const who = s.by === 'you' ? 'Disparaste' : 'El rival disparó';
  const res = { agua: '¡Agua!', tocado: `¡Tocado! (${s.shipName})`, hundido: `¡Hundido! Se fue a pique el ${s.shipName}` }[s.result];
  return `${who} a ${coord(s.x, s.y)}: ${res}`;
}

function render() {
  if (!view) return;
  $('#room-code').textContent = view.roomId;

  const st = statusText();
  const status = $('#status');
  status.textContent = st.text;
  status.className = `status ${st.cls ?? ''}`;
  $('#last-shot').textContent = lastShotText();

  $('#fleet-panel').hidden = !isPlacing();
  $('#enemy-wrap').hidden = view.phase === 'placing';

  // Tableros: en celular el del momento se agranda y el otro queda chico (el CSS decide el tamaño).
  const inGame = view.phase !== 'placing';
  const myTurn = view.phase === 'battle' && view.yourTurn;
  const boards = $('#boards');
  boards.classList.toggle('in-game', inGame);
  boards.classList.toggle('focus-enemy', inGame && mobileView === 'enemy');
  boards.classList.toggle('focus-mine', inGame && mobileView === 'mine');
  boards.classList.toggle('my-turn', myTurn);
  boards.classList.toggle('their-turn', view.phase === 'battle' && !view.yourTurn);
  syncDanger();
  setAmbient(view.phase !== 'battle' ? 'off' : view.yourTurn ? 'calm' : 'tension');
  document.title = myTurn ? '🎯 ¡Tu turno! · Capi Wars' : 'Capi Wars';

  const total = fleet().length;
  const mySunk = view.you.ships.filter((s) =>
    cellsOf(s).every(([x, y]) => view.you.shotsReceived.some((r) => r.x === x && r.y === y))).length;
  const hint = '<span class="small-hint">Tocá para agrandar</span>';
  $('#my-title').innerHTML = inGame
    ? `⚓ Tu flota <span class="meta">· ${total - mySunk}/${total} a flote</span>${hint}`
    : '⚓ Tu flota';
  $('#enemy-title').innerHTML =
    `🎯 Aguas enemigas <span class="meta">· ${total - view.enemy.sunk.length}/${total} a flote</span>${hint}`;

  renderMyBoard();
  renderEnemyBoard();
  if (isPlacing()) renderFleetPanel();

  const over = $('#over');
  over.hidden = view.phase !== 'over';
  if (view.phase === 'over') {
    $('#over-text').textContent = view.winner === 'you' ? '¿Otra ronda, capitán?' : '¿Te tomás revancha?';
    const btn = $('#btn-rematch');
    btn.disabled = view.you.wantsRematch;
    btn.textContent = view.you.wantsRematch
      ? 'Esperando al rival…'
      : view.opponent?.wantsRematch ? 'Tu rival quiere revancha: ¡aceptar!' : 'Revancha';
  }
}

// Celular: tocar el tablero chico lo agranda (sin disparar ni mover barcos).
for (const [sel, which] of [['.board-wrap.mine', 'mine'], ['#enemy-wrap', 'enemy']]) {
  $(sel).addEventListener('click', (e) => {
    if (!isMobile() || !view || view.phase === 'placing' || mobileView === which) return;
    e.stopPropagation();
    e.preventDefault();
    switchView(which);
  }, true);
}

function renderSoundButton() {
  const b = $('#btn-sound');
  b.textContent = isMuted() ? '🔇' : '🔊';
  b.setAttribute('aria-label', isMuted() ? 'Activar sonidos' : 'Silenciar sonidos');
}
$('#btn-sound').addEventListener('click', () => {
  setMuted(!isMuted());
  renderSoundButton();
  if (!isMuted()) play('colocar');
});
renderSoundButton();

// Los tableros se arman una sola vez; render() solo cambia clases.
buildBoard($('#my-board'), onMyBoardClick, (pos) => {
  placement.hover = pos;
  if (isPlacing()) renderMyBoard();
});
buildBoard($('#enemy-board'), onEnemyClick);
