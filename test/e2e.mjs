// Prueba de punta a punta contra un servidor corriendo: dos jugadores juegan una partida completa.
// Uso: npm run dev (en otra terminal) y luego: node test/e2e.mjs [url]
import { io } from 'socket.io-client';

const URL = process.argv[2] ?? 'http://localhost:3000';
const FLEET = [
  { id: 'galeon', len: 5 }, { id: 'fragata', len: 4 }, { id: 'bergantin', len: 3 },
  { id: 'balandra', len: 3 }, { id: 'bote', len: 2 },
];
const ships = FLEET.map((f, i) => ({ id: f.id, x: 0, y: i * 2, dir: 'h' }));
const targets = FLEET.flatMap((f, i) => Array.from({ length: f.len }, (_, k) => [k, i * 2]));

const connect = () => new Promise((res, rej) => {
  const s = io(URL, { transports: ['websocket'] });
  s.latest = null;
  s.on('state', (v) => { s.latest = v; });
  s.once('connect', () => res(s));
  s.once('connect_error', rej);
});
const call = (s, ev, payload) => new Promise((res) => s.emit(ev, payload, res));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (cond, msg) => { if (!cond) throw new Error(`FALLÓ: ${msg}`); console.log(`✓ ${msg}`); };

const a = await connect();
const b = await connect();

const created = await call(a, 'room:create', {});
check(created.ok && /^[A-Z0-9]{6}$/.test(created.roomId), `sala creada (${created.roomId})`);
const joined = await call(b, 'room:join', { roomId: created.roomId });
check(joined.ok, 'segundo jugador se une');

const c = await connect();
check(!(await call(c, 'room:join', { roomId: created.roomId })).ok, 'un tercer jugador es rechazado');
c.close();

check(!(await call(a, 'ships:place', { ships: ships.slice(1) })).ok, 'flota incompleta rechazada');
check((await call(a, 'ships:place', { ships })).ok, 'jugador A ubica su flota');
check((await call(b, 'ships:place', { ships })).ok, 'jugador B ubica su flota');
await wait(100);
check(a.latest.phase === 'battle' && b.latest.phase === 'battle', 'arranca la batalla');
check(a.latest.enemy.revealed.length === 0 && !('ships' in a.latest.enemy), 'no se filtran los barcos del rival');

const [first, second] = a.latest.yourTurn ? [a, b] : [b, a];
check(!(await call(second, 'shot:fire', { x: 0, y: 0 })).ok, 'no se puede disparar fuera de turno');

let miss = 0;
for (const [x, y] of targets) {
  check((await call(first, 'shot:fire', { x, y })).ok || false, `disparo a ${x},${y}`);
  await wait(20);
  if (first.latest.phase === 'over') break;
  await call(second, 'shot:fire', { x: 5 + (miss % 5), y: Math.floor(miss / 5) });
  miss++;
  await wait(20);
}
check(first.latest.winner === 'you' && second.latest.winner === 'opponent', 'gana quien hundió toda la flota');
check(second.latest.enemy.revealed.length === 5, 'al terminar se revela la flota rival');

// Reconexión: el perdedor se desconecta y vuelve con su token.
const loserToken = second === a ? created.token : joined.token;
second.close();
await wait(100);
check(first.latest.opponent.connected === false, 'el ganador ve que el rival se desconectó');
const back = await connect();
const rejoin = await call(back, 'room:join', { roomId: created.roomId, token: loserToken });
check(rejoin.ok, 'el rival se reconecta con su token');
await wait(100);
check(back.latest.phase === 'over' && back.latest.winner === 'opponent', 'recupera el estado de la partida');

await call(first, 'game:rematch', {});
await call(back, 'game:rematch', {});
await wait(100);
check(first.latest.phase === 'placing' && !first.latest.you.ready, 'revancha: vuelven a ubicar barcos');

first.close();
back.close();
console.log('\nTodo OK 🏴‍☠️');
process.exit(0);
