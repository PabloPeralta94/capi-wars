/* global io */
// Cliente de Capi Wars. El servidor es la autoridad: acá solo se dibuja y se envían intenciones.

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
document.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType || 'mouse'; }, true);
const isTouch = () => lastPointer === 'touch' || lastPointer === 'pen';
const vibrate = (ms) => { try { navigator.vibrate?.(ms); } catch { /* no soportado */ } };

function switchView(next, delay = 0) {
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => { mobileView = next; render(); }, delay);
}

// ---------- utilidades ----------
// sessionStorage: es por pestaña (dos pestañas = dos jugadores) y sobrevive a recargas.
const store = (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* sin storage: no pasa nada */ } };
const load = (k) => { try { return sessionStorage.getItem(k); } catch { return null; } };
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

  // Celular: después de cada disparo se deja ver el resultado ~1 s y se cambia de tablero.
  const turnChanged = !prev || prev.phase !== next.phase || prev.yourTurn !== next.yourTurn;
  if (next.phase === 'battle' && turnChanged) {
    const firstTurn = prev?.phase !== 'battle';
    switchView(next.yourTurn ? 'enemy' : 'mine', firstTurn ? 0 : 1100);
    if (next.yourTurn && !firstTurn) vibrate(60);
  }
  if (next.phase === 'over' && prev?.phase === 'battle') switchView('enemy', 1500);
  const gotHit = next.lastShot?.by === 'opponent' && next.lastShot.result !== 'agua' &&
    (prev?.you.shotsReceived.length ?? 0) < next.you.shotsReceived.length;
  if (gotHit) vibrate([120, 60, 120]);

  pending = false;
  aim = null;
  render();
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
  if (!canPlace(ship, placement.ships)) return toast('No entra ahí. Probá otra casilla o rotalo.');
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
            ? (aim ? `Apuntando a ${coord(aim.x, aim.y)}: tocá de nuevo para disparar.` : '¡Tu turno! Tocá una casilla para apuntar.')
            : '¡Tu turno! Disparale a las aguas enemigas.',
          cls: 'your-turn',
        }
      : { text: 'Turno del rival… ¡agarrate del mástil!' };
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

  // Pestañas de celular (el CSS las muestra solo en pantallas chicas).
  const inGame = view.phase !== 'placing';
  const tabs = $('#view-tabs');
  tabs.hidden = !inGame;
  tabs.classList.toggle('your-turn', view.phase === 'battle' && view.yourTurn);
  tabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === mobileView)));
  const boards = $('#boards');
  boards.classList.toggle('show-enemy', inGame && mobileView === 'enemy');
  boards.classList.toggle('show-mine', inGame && mobileView === 'mine');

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

$('#view-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]');
  if (b) switchView(b.dataset.view);
});

// Los tableros se arman una sola vez; render() solo cambia clases.
buildBoard($('#my-board'), onMyBoardClick, (pos) => {
  placement.hover = pos;
  if (isPlacing()) renderMyBoard();
});
buildBoard($('#enemy-board'), onEnemyClick);
